import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runInTransaction } from '../../src/platform/database/transaction.js';
import { runPendingMigrations } from '../../src/platform/database/migration-runner.js';
import { verifyDatabaseReadiness } from '../../src/platform/runtime/readiness-verifier.js';
import { checkIndexes } from '../../scripts/check-indexes.js';
import { OperationRequest } from '../../src/platform/idempotency/operation-request.model.js';
import {
  beginOperation,
  completeOperation,
  createLeaseOwner,
  hashCanonicalRequest
} from '../../src/platform/idempotency/idempotency.service.js';
import { acquireJobLease, releaseJobLease } from '../../src/platform/jobs/job-lease.js';
import { JobLease } from '../../src/platform/jobs/job-lease.model.js';

const TEST_URI = process.env.MONGODB_TEST_URI || '';
const isSafeTestUri = Boolean(TEST_URI) && /test/i.test(TEST_URI);

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(here, '..', '..', 'src', 'migrations');

describe.skipIf(!isSafeTestUri)('Phase 01.1 — Live MongoDB Replica Set Integration Verification', () => {
  beforeAll(async () => {
    await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 10_000, autoIndex: false, autoCreate: false });
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') {
      throw new Error('MONGODB_TEST_URI must point to a MongoDB Replica Set or mongos');
    }
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  });

  it('applies pending migrations idempotently and passes verifyDatabaseReadiness()', async () => {
    await runPendingMigrations(MIGRATIONS_DIR, { connection: mongoose.connection });
    const secondRun = await runPendingMigrations(MIGRATIONS_DIR, { connection: mongoose.connection });
    expect(secondRun.applied).toEqual([]);

    // The documented deployment runs additive index application after migrations.
    // Do not allow automatic Mongoose index creation to race historical migrations.
    const indexResult = await checkIndexes({ apply: true, connection: mongoose.connection.db });
    expect(indexResult.ok, JSON.stringify({ missing: indexResult.missing, mismatched: indexResult.mismatched })).toBe(true);
    const readiness = await verifyDatabaseReadiness({
      migrationsDir: MIGRATIONS_DIR,
      db: mongoose.connection.db
    });
    expect(readiness.ok).toBe(true);
  });

  it('rolls back multi-document writes atomically on failure inside runInTransaction', async () => {
    const key = `live-rollback-${Date.now()}`;
    const actorId = 'live-test-actor';
    const scope = 'live.rollback.test';
    const requestHash = hashCanonicalRequest({ amount: '100' });

    await expect(
      runInTransaction(async (tx) => {
        await OperationRequest.create(
          [
            {
              actorId,
              scope,
              key,
              requestHash,
              status: 'PROCESSING',
              leaseOwner: createLeaseOwner('live'),
              fencingToken: 1,
              leaseUntil: new Date(Date.now() + 30_000)
            }
          ],
          { session: tx.session }
        );
        throw new Error('SIMULATED_MID_TRANSACTION_FAILURE');
      })
    ).rejects.toThrow('SIMULATED_MID_TRANSACTION_FAILURE');

    const persisted = await OperationRequest.findOne({ actorId, scope, key }).lean();
    expect(persisted).toBeNull();
  });

  it('commits business write + operation completion atomically and enforces monotonic JobLease fencing', async () => {
    const key = `live-atomic-${Date.now()}`;
    const actorId = 'live-test-actor';
    const scope = 'live.atomic.test';
    const requestHash = hashCanonicalRequest({ amount: '50' });
    const leaseOwner = createLeaseOwner('live');

    const started = await beginOperation({ actorId, scope, key, requestHash, leaseOwner });
    expect(started.state).toBe('NEW');

    await runInTransaction(async (tx) => {
      await completeOperation(
        started.operation._id,
        { status: 201, payload: { ok: true, data: { live: true } } },
        { leaseOwner, fencingToken: started.operation.fencingToken, session: tx.session }
      );
    });

    const completed = await OperationRequest.findById(started.operation._id).lean();
    expect(completed.status).toBe('COMPLETED');
    expect(completed.permanentDeduplication).toBe(true);
    expect(completed.expiresAt).toBeNull();

    // JobLease monotonic fencingToken across release & re-acquire
    const jobName = `live-job-${Date.now()}`;
    const l1 = await acquireJobLease(jobName, { leaseMs: 10_000 });
    expect(l1.fencingToken).toBe(1);
    const contested = await acquireJobLease(jobName, { leaseMs: 10_000 });
    expect(contested).toBeNull();
    await releaseJobLease(jobName, {
      ownerId: l1.ownerId,
      acquisitionId: l1.acquisitionId,
      fencingToken: l1.fencingToken
    });
    const l2 = await acquireJobLease(jobName, { leaseMs: 10_000 });
    expect(l2.fencingToken).toBe(2);
    await JobLease.deleteOne({ name: jobName });
    await OperationRequest.deleteOne({ _id: started.operation._id });
  });
});
