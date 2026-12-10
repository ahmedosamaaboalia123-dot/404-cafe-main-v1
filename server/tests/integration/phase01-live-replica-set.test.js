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
  acknowledgeOperationOutcome,
  listOpenOperationIntents,
  completeOperation,
  createLeaseOwner,
  hashCanonicalRequest
} from '../../src/platform/idempotency/idempotency.service.js';
import { acquireJobLease, releaseJobLease } from '../../src/platform/jobs/job-lease.js';
import { JobLease } from '../../src/platform/jobs/job-lease.model.js';
import { OutboxEvent } from '../../src/platform/events/outbox-event.model.js';
import { claimOutboxBatch, markPublished, scheduleRetry } from '../../src/platform/events/outbox-publisher.js';
import { enqueueDomainEvent } from '../../src/platform/events/outbox-writer.js';
import { AuditEvent } from '../../src/platform/audit/audit-event.model.js';
import { writeAudit } from '../../src/platform/audit/audit-writer.js';
import { CashDrawerShift, DrawerShiftAlert } from '../../src/modules/drawer/drawer.models.js';
import { emitDueShiftWarnings } from '../../src/modules/drawer/open-shift-warning.service.js';
import { closeShift } from '../../src/modules/drawer/drawer.service.js';
import { toDecimal128 } from '../../src/platform/database/decimal.js';
import { withJobLease } from '../../src/platform/jobs/job-lease.js';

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

  it('coordinates different browser keys using a unique shared slot and keeps it until acknowledgement', async () => {
    const actorId = 'g03-shared-' + Date.now();
    const scope = 'g03.test';
    const coordinationSlot = hashCanonicalRequest({ id: 'resource-1' });
    const requestHash = hashCanonicalRequest({ amount: '10' });
    try {
      const inputs = ['browser-a', 'browser-b'].map(key => ({ actorId, scope, key, coordinationSlot, requestHash, leaseOwner: createLeaseOwner('g03') }));
      const competing = await Promise.allSettled(inputs.map(input => beginOperation(input)));
      expect(competing.filter(x => x.status === 'fulfilled')).toHaveLength(1);
      const winner = competing.find(x => x.status === 'fulfilled').value.operation;
      const loser = competing.find(x => x.status === 'rejected');
      expect(loser.reason).toMatchObject({ code: 'OPERATION_SLOT_OCCUPIED' });
      expect(await OperationRequest.countDocuments({ actorId, scope })).toBe(1);
      await expect(acknowledgeOperationOutcome({ actorId, scope, key: winner.key })).rejects.toMatchObject({ code: 'UNKNOWN_OPERATION_OUTCOME' });
      await completeOperation(winner._id, { status: 201, payload: { ok: true, data: { done: true } } }, { leaseOwner: winner.leaseOwner, fencingToken: winner.fencingToken });
      expect((await listOpenOperationIntents(actorId)).entries).toHaveLength(1);
      await expect(beginOperation({ ...inputs[0], key: 'third-browser' })).rejects.toMatchObject({ code: 'OPERATION_SLOT_OCCUPIED' });
      await expect(acknowledgeOperationOutcome({ actorId: 'wrong-actor', scope, key: winner.key })).rejects.toMatchObject({ code: 'OPERATION_NOT_FOUND' });
      expect(await acknowledgeOperationOutcome({ actorId, scope, key: winner.key })).toMatchObject({ status: 'COMPLETED' });
      expect((await listOpenOperationIntents(actorId)).entries).toHaveLength(0);
      const newIntent = await beginOperation({ ...inputs[0], key: 'new-intent' });
      expect(newIntent.state).toBe('NEW');
      const replay = await beginOperation({ ...inputs[0], key: winner.key });
      expect(replay.state).toBe('COMPLETED');
    } finally { await OperationRequest.deleteMany({ actorId }); }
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

  it('G04: claims only the head of each aggregate across concurrent workers and delayed retries', async () => {
    const aggregateType = 'G04Integration';
    const a = 'a-' + new mongoose.Types.ObjectId();
    const b = 'b-' + new mongoose.Types.ObjectId();
    const now = new Date();
    const event = (aggregateId, sequence, priority) => ({
      aggregateType, aggregateId, sequence, priority, eventType: 'g04.test',
      payloadSafe: {}, nextAttemptAt: now
    });
    const owned = (row, time = now) => ({ leaseOwner: row.leaseOwner, fencingToken: row.fencingToken, now: time });
    try {
      await OutboxEvent.create([event(a, 1, 0), event(a, 2, 100), event(b, 1, 10)]);
      const rows = (await Promise.all(['worker-a', 'worker-b'].map(workerId =>
        claimOutboxBatch({ workerId, limit: 10 }, { now })
      ))).flat().filter(row => row.aggregateType === aggregateType);
      expect(rows).toHaveLength(2);
      expect(rows.map(row => row.sequence)).toEqual([1, 1]);
      const head = rows.find(row => row.aggregateId === a);
      const other = rows.find(row => row.aggregateId === b);
      expect(head).toBeDefined();
      expect(other).toBeDefined();
      expect((await claimOutboxBatch({ workerId: 'worker-c' }, { now })).filter(row => row.aggregateType === aggregateType)).toHaveLength(0);
      expect(await markPublished(other._id, owned(other))).not.toBeNull();
      expect(await scheduleRetry(head._id, new Error('temporary'), { ...owned(head), delayMs: 60000 })).not.toBeNull();
      expect((await claimOutboxBatch({ workerId: 'worker-c' }, { now })).filter(row => row.aggregateType === aggregateType)).toHaveLength(0);
      const later = new Date(Date.now() + 120000);
      const retried = (await claimOutboxBatch({ workerId: 'worker-c' }, { now: later })).find(row => row.aggregateId === a);
      expect(retried.sequence).toBe(1);
      expect(retried.fencingToken).toBeGreaterThan(head.fencingToken);
      expect(await markPublished(head._id, owned(head, later))).toBeNull();
      expect(await markPublished(retried._id, owned(retried, later))).not.toBeNull();
      const next = (await claimOutboxBatch({ workerId: 'worker-d' }, { now: later })).find(row => row.aggregateId === a);
      expect(next.sequence).toBe(2);
    } finally {
      await OutboxEvent.deleteMany({ aggregateType, aggregateId: { $in: [a, b] } });
    }
  });

  it('G04: rolls back both audit and outbox on a business transaction failure', async () => {
    const aggregateType = 'G04Integration';
    const aggregateId = String(new mongoose.Types.ObjectId());
    const audit = { eventType: 'G04_TEST', category: 'BUSINESS', module: 'orders', action: 'TEST', actor: { type: 'SYSTEM', id: 'g04-system', name: 'G04' }, entity: { type: aggregateType, id: aggregateId }, result: 'SUCCESS', severity: 'INFO' };
    try {
      await expect(runInTransaction(async () => {
        await writeAudit(audit);
        await enqueueDomainEvent({ aggregateType, aggregateId, eventType: 'g04.test', sequence: 1, payload: {} });
        throw new Error('G04_ROLLBACK');
      })).rejects.toThrow('G04_ROLLBACK');
      expect(await AuditEvent.countDocuments({ 'entity.id': aggregateId })).toBe(0);
      expect(await OutboxEvent.countDocuments({ aggregateType, aggregateId })).toBe(0);
      await runInTransaction(async () => {
        await writeAudit(audit);
        await enqueueDomainEvent({ aggregateType, aggregateId, eventType: 'g04.test', sequence: 1, payload: {} });
      });
      expect(await AuditEvent.countDocuments({ 'entity.id': aggregateId })).toBe(1);
      expect(await OutboxEvent.countDocuments({ aggregateType, aggregateId })).toBe(1);
    } finally {
      await AuditEvent.collection.deleteMany({ 'entity.id': aggregateId });
      await OutboxEvent.deleteMany({ aggregateType, aggregateId });
    }
  });


  it('G05: preserves an overdue cash drawer and persists exactly one warning event', async () => {
    const shiftId = new mongoose.Types.ObjectId();
    const now = new Date();
    const due = new Date(now.getTime() - 1000);
    const openedAt = new Date(now.getTime() - 24 * 3600000);
    const amount = toDecimal128('150');
    const zero = toDecimal128('0');
    try {
      await CashDrawerShift.create({
        _id: shiftId, shiftNo: 'G05-' + String(shiftId), drawerKey: 'G05-' + String(shiftId),
        scopeType: 'EMPLOYEE', scopeId: new mongoose.Types.ObjectId(),
        status: 'OPEN', openingBalance: amount, totalCashIn: zero, totalCashOut: zero,
        netCashMovement: zero, expectedClosingBalance: amount, reconciliationStatus: 'PENDING',
        openedAt, nextOpenShiftWarningAt: due, openedBy: new mongoose.Types.ObjectId()
      });
      const alerts = await emitDueShiftWarnings(now);
      const alert = alerts.find(a => String(a.shiftId) === String(shiftId));
      expect(alert).toBeDefined();
      expect(await OutboxEvent.countDocuments({ aggregateType: 'DrawerShiftAlert', aggregateId: String(alert._id), sequence: 1 })).toBe(1);
      expect(await DrawerShiftAlert.countDocuments({ shiftId })).toBe(1);
      await emitDueShiftWarnings(now);
      expect(await DrawerShiftAlert.countDocuments({ shiftId })).toBe(1);
      await expect(closeShift(shiftId, { actualClosingBalance: '150', forceClose: true }, { actorType: 'SYSTEM' })).rejects.toMatchObject({ code: 'AUTOMATIC_SHIFT_CLOSE_FORBIDDEN' });
      const after = await CashDrawerShift.findById(shiftId).lean();
      expect(after.status).toBe('OPEN');
      expect(after.reconciliationStatus).toBe('PENDING');
      expect(after.actualClosingBalance).toBeUndefined();
      expect(after.expectedClosingBalance.toString()).toBe('150');
    } finally {
      const alerts = await DrawerShiftAlert.find({ shiftId }).select('_id').lean();
      await OutboxEvent.deleteMany({ aggregateType: 'DrawerShiftAlert', aggregateId: { $in: alerts.map(a => String(a._id)) } });
      await DrawerShiftAlert.deleteMany({ shiftId });
      await CashDrawerShift.collection.deleteOne({ _id: shiftId });
    }
  });

  it('G05: keeps a distributed job exclusive until its running callback drains', async () => {
    const name = 'g05-worker-' + new mongoose.Types.ObjectId();
    let release, started;
    const gate = new Promise(resolve => { release = resolve; });
    const entered = new Promise(resolve => { started = resolve; });
    const work = withJobLease(name, async handle => {
      handle.assertOwned();
      started();
      await gate;
      handle.assertOwned();
      return true;
    }, { leaseMs: 5000 });
    try {
      await entered;
      const competing = await withJobLease(name, () => { throw new Error('overlap'); }, { leaseMs: 5000 });
      expect(competing).toEqual({ skipped: true, reason: 'LEASE_HELD' });
      release();
      expect(await work).toMatchObject({ skipped: false, result: true, lost: false });
      expect(await withJobLease(name, () => 'next', { leaseMs: 5000 })).toMatchObject({ skipped: false, result: 'next', lost: false });
    } finally {
      release();
      await work.catch(() => {});
      await JobLease.deleteOne({ name });
    }
  });

});
