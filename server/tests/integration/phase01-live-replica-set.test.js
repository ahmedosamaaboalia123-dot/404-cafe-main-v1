import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createMediaUploadMiddleware } from '../../src/modules/media/media.routes.js';
import { MediaAsset } from '../../src/modules/media/media.models.js';
import { processMediaCleanup, MAX_MEDIA_CLEANUP_ATTEMPTS } from '../../src/modules/media/media.service.js';
import { errorHandler } from '../../src/platform/http/error-handler.js';
import { runInTransaction } from '../../src/platform/database/transaction.js';
import { runPendingMigrations, listPendingMigrations } from '../../src/platform/database/migration-runner.js';
import { Migration } from '../../src/platform/database/migration.model.js';
import { Employee, Role, EmployeeDevice, AuthSession } from '../../src/modules/employees/employee.models.js';
import { employeeAuth } from '../../src/platform/auth/employee-auth.middleware.js';
import { createAuthRouter } from '../../src/modules/auth/auth.routes.js';
import { signAccessToken, verifyAccessToken, createOpaqueToken, hashToken } from '../../src/shared/utils/hash-token.js';
import { createEmployee, updateEmployee, decideDevice } from '../../src/modules/employees/employee.service.js';
import { createDurableRateLimiter, rateBucketId, RATE_POLICIES, RATE_COLLECTION } from '../../src/platform/http/durable-rate-limit.js';
import { login, logout, refreshSession } from '../../src/modules/auth/auth.service.js';
import { hashPassword, verifyPassword } from '../../src/shared/utils/password-hash.js';
import { up as migratePasswords } from '../../src/migrations/009-g07-hash-employee-passwords.mjs';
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


  function mediaHarness({ failAudit = false, delayed = false } = {}) {
    const actorId = new mongoose.Types.ObjectId();
    const remote = new Set();
    let release, entered;
    const started = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    const uploader = {
      upload_stream: vi.fn((opts, callback) => ({
        on() {},
        end() {
          const publicId = opts.folder + '/' + opts.public_id;
          const finish = () => {
            remote.add(publicId);
            callback(null, { public_id: publicId, secure_url: 'https://res.cloudinary.com/demo/' + publicId + '.jpg' });
          };
          entered();
          if (delayed) void gate.then(finish);
          else finish();
        }
      })),
      destroy: vi.fn((publicId, _opts, callback) => {
        const existed = remote.delete(publicId);
        callback(null, { result: existed ? 'ok' : 'not found' });
      })
    };
    const context = {
      cloudinaryPort: { uploader },
      cloudinaryConfig: { folder: 'g06-' + actorId },
      ...(failAudit ? { auditModel: { create: async () => { throw new Error('G06_AUDIT_FAILURE'); } } } : {})
    };
    const app = express();
    app.use((req, res, next) => { req.auth = { actorId, actorType: 'EMPLOYEE' }; res.locals.requestId = 'g06-test'; next(); });
    app.post('/media/uploads', ...createMediaUploadMiddleware({ serviceContext: context }));
    app.use(errorHandler);
    const bytes = Buffer.from([255, 216, 255, 1]);
    const send = (key, file = bytes) => {
      const call = request(app).post('/media/uploads');
      if (key) call.set('Idempotency-Key', key);
      return call.set('X-Operation-Intent-Mode', 'shared-v1').attach('image', file, { filename: 'photo.jpg', contentType: 'image/jpeg' });
    };
    async function dispose() {
      release();
      const rows = await MediaAsset.find({ uploadedBy: actorId }).select('_id').lean();
      await AuditEvent.collection.deleteMany({ 'entity.id': { $in: rows.flatMap(r => [String(r._id), r._id]) } });
      await MediaAsset.deleteMany({ uploadedBy: actorId });
      await OperationRequest.deleteMany({ actorId: String(actorId) });
    }
    return { actorId, uploader, remote, context, send, dispose, started, release };
  }

  it('G06: reserves one binary upload across concurrent requests and replays the committed response', async () => {
    const h = mediaHarness({ delayed: true });
    let first;
    try {
      await h.send(null).expect(422);
      first = h.send('g06-concurrent-key').then(r => r);
      await h.started;
      const competing = await h.send('g06-concurrent-key').expect(409);
      expect(competing.body.error.code).toBe('OPERATION_IN_PROGRESS');
      const conflict = await h.send('g06-concurrent-key', Buffer.from([255,216,255,2])).expect(409);
      expect(conflict.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
      await h.send('g06-other-key').expect(409);
      h.release();
      const response = await first;
      expect(response.status).toBe(201);
      const replay = await h.send('g06-concurrent-key').expect(201);
      expect(replay.body).toEqual(response.body);
      const row = await MediaAsset.findOne({ uploadedBy: h.actorId }).lean();
      expect(row.status).toBe('READY');
      expect(await MediaAsset.countDocuments({ uploadedBy: h.actorId })).toBe(1);
      const op = await OperationRequest.findById(row.operationRequestId).lean();
      expect(op.status).toBe('COMPLETED');
      expect(op.resourceRefs.mediaAssetId).toBe(String(row._id));
      expect(await AuditEvent.countDocuments({ 'entity.id': String(row._id) })).toBe(1);
      expect(h.uploader.upload_stream).toHaveBeenCalledTimes(1);
      expect(h.remote.size).toBe(1);
    } finally { h.release(); await first?.catch(() => {}); await h.dispose(); }
  });

  it('G06: rolls back READY and operation completion when the audit write fails and compensates provider bytes', async () => {
    const h = mediaHarness({ failAudit: true });
    try {
      const response = await h.send('g06-rollback-key').expect(503);
      expect(response.body.error.code).toBe('UNKNOWN_OPERATION_OUTCOME');
      const row = await MediaAsset.findOne({ uploadedBy: h.actorId }).lean();
      expect(row.status).toBe('DELETED');
      expect(row.cleanupStatus).toBe('DONE');
      expect(h.remote.size).toBe(0);
      expect((await OperationRequest.findById(row.operationRequestId)).status).not.toBe('COMPLETED');
      await h.send('g06-rollback-key').expect(503);
      expect(h.uploader.upload_stream).toHaveBeenCalledTimes(1);
    } finally { await h.dispose(); }
  });

  it('G06: cleans a late upload after an expired staging row was already swept', async () => {
    const h = mediaHarness({ delayed: true });
    let first;
    try {
      first = h.send('g06-late-upload-key').then(r => r);
      await h.started;
      const row = await MediaAsset.findOne({ uploadedBy: h.actorId }).lean();
      await MediaAsset.updateOne({ _id: row._id }, { $set: { cleanupNextAttemptAt: new Date(0) } });
      expect(await processMediaCleanup({ ...h.context, assetId: row._id })).toMatchObject({ processed: 1 });
      h.release();
      expect((await first).status).toBe(503);
      const after = await MediaAsset.findById(row._id).lean();
      expect(after.status).toBe('DELETED');
      expect(after.cleanupStatus).toBe('DONE');
      expect(h.remote.size).toBe(0);
      expect(h.uploader.destroy).toHaveBeenCalledTimes(2);
    } finally { h.release(); await first?.catch(() => {}); await h.dispose(); }
  });

  it('G06: terminalizes exhausted cleanup and permits no additional provider deletion', async () => {
    const h = mediaHarness();
    try {
      const response = await h.send('g06-exhaustion-key').expect(201);
      const assetId = response.body.data.asset.id;
      await MediaAsset.updateOne({ _id: assetId }, { $set: { status: 'DELETED', cleanupStatus: 'PENDING', cleanupAttempts: MAX_MEDIA_CLEANUP_ATTEMPTS, cleanupNextAttemptAt: new Date(0) } });
      expect(await processMediaCleanup({ ...h.context, assetId })).toMatchObject({ processed: 0, failed: 1, exhausted: 1 });
      expect((await MediaAsset.findById(assetId)).cleanupStatus).toBe('FAILED');
      expect(await processMediaCleanup({ ...h.context, assetId })).toMatchObject({ processed: 0, failed: 0 });
      expect(h.uploader.destroy).not.toHaveBeenCalled();
    } finally { await h.dispose(); }
  });


  it('G07: migrates legacy accounts without changing the password, resumes safely and rejects conflicting credentials', async () => {
    const collection = mongoose.connection.db.collection('employees');
    const ids = Array.from({ length: 3 }, () => new mongoose.Types.ObjectId());
    const password = '  legacy-كلمة مرور  ';
    const oldHash = await hashPassword(password);
    // Fixtures are inserted into the raw disposable database to represent the old schema.
    try {
      await collection.insertMany([
        { _id: ids[0], passwordPlainText: password, employeeCode: 'G07-A-' + ids[0], isDeleted: true },
        { _id: ids[1], passwordHash: oldHash, employeeCode: 'G07-B-' + ids[1] },
        { _id: ids[2], passwordPlainText: 'different', passwordHash: oldHash, employeeCode: 'G07-C-' + ids[2] }
      ]);
      await expect(migratePasswords({ connection: mongoose.connection })).rejects.toThrow('G07_CONFLICTING_CREDENTIAL_REQUIRES_ADMIN_RESET');
      await collection.updateOne({ _id: ids[2] }, { $set: { passwordPlainText: password } });
      await migratePasswords({ connection: mongoose.connection });
      const a = await collection.findOne({ _id: ids[0] });
      const b = await collection.findOne({ _id: ids[1] });
      const c = await collection.findOne({ _id: ids[2] });
      expect(a).not.toHaveProperty('passwordPlainText');
      expect(c).not.toHaveProperty('passwordPlainText');
      expect(a.isDeleted).toBe(true);
      expect(await verifyPassword(password, a.passwordHash)).toBe(true);
      expect(await verifyPassword(password.trim(), a.passwordHash)).toBe(false);
      expect(b.passwordHash).toBe(oldHash);
      expect(c.passwordHash).toBe(oldHash);
      await migratePasswords({ connection: mongoose.connection });
      expect((await collection.findOne({ _id: ids[0] })).passwordHash).toBe(a.passwordHash);
    } finally {
      await collection.deleteMany({ _id: { $in: ids } });
    }
  });

  it('G07: migration readiness refuses failed or interrupted credential migrations', async () => {
    const name = '009-g07-hash-employee-passwords';
    const original = await Migration.findOne({ name }).lean();
    expect(original?.status).toBe('APPLIED');
    try {
      await Migration.updateOne({ name }, { $set: { status: 'FAILED', completedAt: null } });
      expect((await listPendingMigrations(MIGRATIONS_DIR)).pending.map(x => x.name)).toContain(name);
      expect((await verifyDatabaseReadiness({ migrationsDir: MIGRATIONS_DIR, db: mongoose.connection.db })).ok).toBe(false);
      await runPendingMigrations(MIGRATIONS_DIR, { connection: mongoose.connection });
      expect((await listPendingMigrations(MIGRATIONS_DIR)).pending.map(x => x.name)).not.toContain(name);
    } finally {
      await Migration.updateOne({ name }, { $set: { status: original.status, completedAt: original.completedAt, error: original.error ?? null } });
    }
  });

  it('G07: create and update persist only password hashes; old credentials cannot authenticate after reset', async () => {
    const unique = new mongoose.Types.ObjectId().toString();
    const role = await Role.create({ name: 'G07-role-' + unique, level: 1 });
    const name = 'G07-employee-' + unique;
    const actorId = new mongoose.Types.ObjectId();
    const context = { actorId, actorType: 'EMPLOYEE' };
    let employeeId;
    try {
      const created = await createEmployee({
        name, passwordPlainText: 'before-reset', position: 'Test', employeeCode: 'G07-' + unique,
        roleId: role._id, status: 'INACTIVE', workStart: '09:00', workEnd: '17:00', timezone: 'Africa/Cairo', wage: 0
      }, context);
      employeeId = created.employee._id;
      const raw = await Employee.collection.findOne({ _id: employeeId });
      expect(raw).not.toHaveProperty('passwordPlainText');
      expect(await verifyPassword('before-reset', raw.passwordHash)).toBe(true);
      const selected = await Employee.findById(employeeId).lean();
      expect(selected).not.toHaveProperty('passwordHash');
      expect(JSON.stringify(created.employee)).not.toContain(raw.passwordHash);
      const updated = await updateEmployee(employeeId, { expectedVersion: raw.__v, passwordPlainText: 'after-reset' }, context);
      expect(updated.passwordChanged).toBe(true);
      const after = await Employee.collection.findOne({ _id: employeeId });
      expect(after).not.toHaveProperty('passwordPlainText');
      expect(await verifyPassword('before-reset', after.passwordHash)).toBe(false);
      expect(await verifyPassword('after-reset', after.passwordHash)).toBe(true);
      // Inactive account blocks token issuance; successful credential verification
      // reaches the inactivity check, while the old credential fails earlier.
      await expect(login({ name, password: 'before-reset', fingerprint: 'g07-test-fingerprint', device: {} }, context)).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
      await expect(login({ name, password: 'after-reset', fingerprint: 'g07-test-fingerprint', device: {} }, context)).rejects.toMatchObject({ code: 'EMPLOYEE_INACTIVE' });
    } finally {
      if (employeeId) {
        await AuditEvent.collection.deleteMany({ 'entity.id': { $in: [employeeId, String(employeeId)] } });
        await OutboxEvent.deleteMany({ aggregateType: 'Employee', aggregateId: String(employeeId) });
        await mongoose.connection.db.collection('loginattempts').deleteMany({ employeeId });
        await Employee.collection.deleteOne({ _id: employeeId });
      }
      await Role.deleteOne({ _id: role._id });
    }
  });


  async function g08Fixture() {
    const actorId = new mongoose.Types.ObjectId();
    const name = 'G08-' + actorId;
    const role = await Role.create({ name, level: 1 });
    const employee = await Employee.create({ _id: actorId, name, normalizedName: name,
      employeeCode: name, passwordHash: await hashPassword('g08-test-password'), position: 'Test',
      roleId: role._id, workStart: '09:00', workEnd: '17:00', status: 'ACTIVE', permissionsVersion: 1 });
    const devices = [];
    for (let i = 0; i < 4; i++) {
      const fingerprint = name + '-' + i;
      devices.push(await EmployeeDevice.create({ employeeId: actorId, fingerprint,
        fingerprintHash: hashToken(fingerprint), status: 'APPROVED', firstSeenAt: new Date(), lastSeenAt: new Date() }));
    }
    const config = { auth: { accessSecret: 'g08-integration-key-at-least-32-characters', accessKeyId: 'g08-current', accessTtlSeconds: 900, refreshTtlMs: 3600000 } };
    const context = { config, actorType: 'EMPLOYEE', actorId };
    async function makeSession(index, overrides = {}) {
      const token = createOpaqueToken();
      const session = await AuthSession.create({ employeeId: actorId, deviceId: devices[index]._id,
        refreshTokenHash: hashToken(token), familyId: name + '-family-' + index,
        permissionsVersion: 1, expiresAt: new Date(Date.now()+3600000), revokedAt: null, ...overrides });
      return { token, session };
    }
    const tokenFor = (session, overrides = {}) => signAccessToken({
      sub: String(actorId), did: String(session.deviceId), sid: String(session._id), pv: 1, ...overrides
    }, config.auth.accessSecret, 900, Date.now(), { kid: config.auth.accessKeyId });
    const app = express();
    app.get('/protected', employeeAuth(config), (req,res) => res.json({ actorId: req.auth.actorId, deviceId: req.auth.deviceId }));
    app.use(errorHandler);
    const access = token => request(app).get('/protected').set('Authorization', 'Bearer '+token);
    async function dispose() {
      const sessions = await AuthSession.find({ employeeId: actorId }).select('_id').lean();
      await AuditEvent.collection.deleteMany({ 'entity.id': { $in: sessions.flatMap(s => [s._id, String(s._id)]) } });
      await AuthSession.deleteMany({ employeeId: actorId });
      await EmployeeDevice.deleteMany({ employeeId: actorId });
      await Employee.collection.deleteOne({ _id: actorId });
      await Role.deleteOne({ _id: role._id });
    }
    return { actorId, employee, devices, context, config, makeSession, tokenFor, access, dispose };
  }

  it('G08: rejects a signed token with mismatched identity and observes database revocation immediately', async () => {
    const f = await g08Fixture();
    try {
      const {session, token} = await f.makeSession(0);
      const jwt = f.tokenFor(session);
      await f.access(jwt).expect(200);
      await f.access(f.tokenFor(session, { did: String(f.devices[1]._id) })).expect(401);
      await f.access(f.tokenFor(session, { sub: String(new mongoose.Types.ObjectId()) })).expect(401);
      await logout({ refreshToken: token }, f.context);
      await f.access(jwt).expect(401);
    } finally { await f.dispose(); }
  });

  it('G08: old expired and logged-out refresh tokens cannot revoke unrelated active sessions', async () => {
    const f = await g08Fixture();
    try {
      const loggedOut = await f.makeSession(0, { revokedAt: new Date(), revokeReason: 'LOGOUT' });
      const expired = await f.makeSession(1, { expiresAt: new Date(Date.now()-1000) });
      const other = await f.makeSession(2);
      await expect(refreshSession(loggedOut.token, f.context)).rejects.toMatchObject({code:'INVALID_REFRESH_TOKEN'});
      await expect(refreshSession(expired.token, f.context)).rejects.toMatchObject({code:'INVALID_REFRESH_TOKEN'});
      expect((await AuthSession.findById(other.session._id)).revokedAt).toBeNull();
      await f.access(f.tokenFor(other.session)).expect(200);
    } finally { await f.dispose(); }
  });

  it('G08: concurrent refresh has one winner and reuse revokes only the rotated family', async () => {
    const f = await g08Fixture();
    try {
      const first = await f.makeSession(0);
      const other = await f.makeSession(1);
      const results = await Promise.allSettled([
        refreshSession(first.token, f.context), refreshSession(first.token, f.context)
      ]);
      const wins = results.filter(x=>x.status==='fulfilled');
      const loses = results.filter(x=>x.status==='rejected');
      expect(wins).toHaveLength(1);
      expect(loses).toHaveLength(1);
      expect(loses[0].reason.code).toBe('REFRESH_IN_PROGRESS');
      const rotated = wins[0].value;
      const claims = verifyAccessToken(rotated.accessToken, f.config.auth.accessSecret, Date.now(), {kid:f.config.auth.accessKeyId});
      expect(claims.ver).toBe(2);
      expect(await AuthSession.countDocuments({employeeId:f.actorId,deviceId:first.session.deviceId,revokedAt:null})).toBe(1);
      await f.access(f.tokenFor(first.session)).expect(401);
      await f.access(rotated.accessToken).expect(200);
      await AuthSession.updateOne({_id:first.session._id},{$set:{revokedAt:new Date(Date.now()-31000)}});
      await expect(refreshSession(first.token,f.context)).rejects.toMatchObject({code:'TOKEN_THEFT_DETECTED'});
      expect((await AuthSession.findById(claims.sid)).revokeReason).toBe('TOKEN_REUSE_DETECTED');
      expect((await AuthSession.findById(other.session._id)).revokedAt).toBeNull();
      await f.access(rotated.accessToken).expect(401);
      await f.access(f.tokenFor(other.session)).expect(200);
    } finally { await f.dispose(); }
  });

  it('G08: refresh rejects a session that references a device owned by a different employee', async () => {
    const f = await g08Fixture();
    try {
      const {session,token} = await f.makeSession(0);
      await EmployeeDevice.updateOne({_id:session.deviceId},{$set:{employeeId:new mongoose.Types.ObjectId()}});
      await expect(refreshSession(token,f.context)).rejects.toMatchObject({code:'SESSION_STALE'});
      expect((await AuthSession.findById(session._id)).revokeReason).toBe('AUTH_STATE_CHANGED');
      await EmployeeDevice.updateOne({_id:session.deviceId},{$set:{employeeId:f.actorId}});
    } finally { await f.dispose(); }
  });


  it('G09: browser login and rotation set scoped secure HttpOnly cookies, reject cross-origin use, and never return refresh tokens', async () => {
    const f=await g08Fixture();
    const marker='00000000-0000-4000-8000-000000000009';
    const marker2='00000000-0000-4000-8000-000000000010';
    const origin='https://admin.example.test';
    const config={...f.config,environment:'production',apiBasePath:'/api/v1',http:{corsOrigins:[origin]},auth:{...f.config.auth,cookieSameSite:'lax'}};
    const app=express();
    app.use(express.json());app.use((_req,res,next)=>{res.locals.requestId='g09-test';next();});
    app.use('/api/v1/auth',createAuthRouter({config}));
    app.use(errorHandler);
    const call=(route,id=marker,allowed=origin)=>request(app).post('/api/v1/auth/'+route).set('Origin',allowed).set('X-Auth-Mode','browser-v1').set('X-Auth-Session',id);
    try{
      const loginBody={name:f.employee.name,password:'g08-test-password',fingerprint:f.devices[0].fingerprint,device:{}};
      const signed=await call('login').send(loginBody).expect(200);
      expect(signed.body.data.auth).toHaveProperty('accessToken');
      expect(signed.body.data.auth).not.toHaveProperty('refreshToken');
      const setCookie=signed.headers['set-cookie'][0];
      expect(setCookie).toMatch(/^__Secure-cafe_refresh_/);
      expect(setCookie).toMatch(/HttpOnly/);expect(setCookie).toMatch(/Secure/);expect(setCookie).toMatch(/SameSite=Lax/);expect(setCookie).toMatch(/Path=\/api\/v1\/auth/);
      const cookie=setCookie.split(';')[0];
      await call('refresh',marker,'https://evil.example.test').set('Cookie',cookie).send({}).expect(403);
      await call('refresh',marker2).set('Cookie',cookie).send({}).expect(401);
      await request(app).post('/api/v1/auth/refresh').set('Cookie',cookie).send({}).expect(401);
      const refreshed=await call('refresh').set('Cookie',cookie).send({}).expect(200);
      expect(refreshed.body.data).not.toHaveProperty('refreshToken');
      const nextCookie=refreshed.headers['set-cookie'][0].split(';')[0];
      expect(nextCookie).not.toBe(cookie);
      const independent=await f.makeSession(1);
      const signed2=await call('login',marker2).send({...loginBody,fingerprint:f.devices[2].fingerprint}).expect(200);
      const cookie2=signed2.headers['set-cookie'][0].split(';')[0];
      // A delayed logout of an already-rotated token cannot clear another cookie or revoke another family.
      const loggedOut=await call('logout').set('Cookie',cookie+'; '+cookie2).send({}).expect(200);
      expect(loggedOut.headers['set-cookie'][0]).toMatch(new RegExp(marker+'='));
      expect(loggedOut.headers['set-cookie'][0]).not.toContain(marker2);
      await call('refresh').set('Cookie',nextCookie).send({}).expect(401);
      await call('refresh',marker2).set('Cookie',cookie2).send({}).expect(200);
      expect((await AuthSession.findById(independent.session._id)).revokedAt).toBeNull();
    }finally{await mongoose.connection.db.collection('loginattempts').deleteMany({employeeId:f.actorId});await f.dispose();}
  });


  it('G10: durable rate limits survive new limiter instances, concurrent admission, and expiry', async () => {
    const scope='public-lookup', key='g10-'+new mongoose.Types.ObjectId();
    const id=rateBucketId(scope,key), collection=mongoose.connection.db.collection(RATE_COLLECTION);
    await collection.deleteOne({_id:id});
    try {
      const a=createDurableRateLimiter({scope}), b=createDurableRateLimiter({scope});
      const results=await Promise.allSettled(Array.from({length:16},(_,i)=>(i%2?a:b).check(key)));
      expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(RATE_POLICIES[scope].limit);
      expect(results.filter(r=>r.status==='rejected').every(r=>r.reason.code==='LOOKUP_RATE_LIMITED')).toBe(true);
      const row=await collection.findOne({_id:id});
      expect(row.count).toBe(10);
      expect(JSON.stringify(row)).not.toContain(key);
      await expect(createDurableRateLimiter({scope}).check(key)).rejects.toMatchObject({code:'LOOKUP_RATE_LIMITED'});
      await collection.updateOne({_id:id},{$set:{expiresAt:new Date(Date.now()-1000)}});
      await expect(createDurableRateLimiter({scope}).check(key)).resolves.toBeUndefined();
      expect((await collection.findOne({_id:id})).count).toBe(1);
      expect((await collection.indexes()).some(i=>i.key.expiresAt===1&&i.expireAfterSeconds===0)).toBe(true);
    } finally {await collection.deleteOne({_id:id});}
  });

  it('G10: auth routes rate-limit before expensive authentication and do not trust a spoofed forwarded address',async()=>{
    const scope='auth-login-ip';
    const collection=mongoose.connection.db.collection(RATE_COLLECTION);
    const ids=['127.0.0.1','::ffff:127.0.0.1','::1'].map(x=>rateBucketId(scope,x));
    await collection.deleteMany({_id:{$in:ids}});
    const app=express();app.use(express.json());app.set('trust proxy',false);
    app.get('/ip',(req,res)=>res.json({ip:req.ip}));
    app.use('/auth',createAuthRouter({config:{http:{corsOrigins:[]},auth:{}}}));
    app.use(errorHandler);
    try{
      // Keep the existing malformed-request contract; only valid requests reach the durable limiter.
      await request(app).post('/auth/login').set('X-Forwarded-For','198.51.100.1').send({}).expect(400);
      expect(await collection.countDocuments({_id:{$in:ids}})).toBe(0);
      const peer=(await request(app).get('/ip').expect(200)).body.ip;
      const limiter=createDurableRateLimiter({scope});
      for(let i=0;i<RATE_POLICIES[scope].limit;i++)await limiter.check(peer);
      const blocked=await request(app).post('/auth/login').set('X-Forwarded-For','203.0.113.9').send({name:'G10 valid',password:'wrong',fingerprint:'g10-fingerprint',device:{}}).expect(429);
      expect(blocked.body.error.code).toBe('RATE_LIMITED');
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      expect(await collection.countDocuments({_id:{$in:ids}})).toBe(1);
    }finally{await collection.deleteMany({_id:{$in:ids}});}
  });

  it('G10: an explicitly blocked admin fingerprint is never automatically approved or issued a session',async()=>{
    const f=await g08Fixture();
    try {
      await Employee.updateOne({_id:f.actorId},{$set:{isRootAdmin:true}});
      await EmployeeDevice.updateOne({_id:f.devices[0]._id},{$set:{status:'BLOCKED',decisionReason:'security-review',blockedAt:new Date()}});
      const input={name:f.employee.name,password:'g08-test-password',fingerprint:f.devices[0].fingerprint,device:{}};
      await expect(login(input,f.context)).rejects.toMatchObject({code:'DEVICE_BLOCKED'});
      expect((await EmployeeDevice.findById(f.devices[0]._id)).status).toBe('BLOCKED');
      expect((await EmployeeDevice.findById(f.devices[0]._id)).decisionReason).toBe('security-review');
      expect(await AuthSession.countDocuments({employeeId:f.actorId})).toBe(0);
    }finally{await mongoose.connection.db.collection('loginattempts').deleteMany({employeeId:f.actorId});await f.dispose();}
  });

  it('G10: concurrent new admin logins cannot exceed the fifth active device',async()=>{
    const f=await g08Fixture();
    try{
      await Employee.updateOne({_id:f.actorId},{$set:{isRootAdmin:true}});
      const base={name:f.employee.name,password:'g08-test-password',device:{}};
      const results=await Promise.allSettled([login({...base,fingerprint:'g10-new-a-'+f.actorId},f.context),login({...base,fingerprint:'g10-new-b-'+f.actorId},f.context)]);
      expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
      expect(results.find(r=>r.status==='rejected').reason.code).toBe('MAX_DEVICES_EXCEEDED');
      expect(await EmployeeDevice.countDocuments({employeeId:f.actorId,status:'APPROVED'})).toBe(5);
      expect(await AuthSession.countDocuments({employeeId:f.actorId,revokedAt:null})).toBe(1);
    }finally{await mongoose.connection.db.collection('loginattempts').deleteMany({employeeId:f.actorId});await f.dispose();}
  });

  it('G10: concurrent approval and login share the same five-device policy lock',async()=>{
    const f=await g08Fixture();
    try{
      await Employee.updateOne({_id:f.actorId},{$set:{isRootAdmin:true}});
      const fingerprint='g10-blocked-'+f.actorId;
      const blocked=await EmployeeDevice.create({employeeId:f.actorId,fingerprint,fingerprintHash:hashToken(fingerprint),status:'BLOCKED'});
      const results=await Promise.allSettled([
        decideDevice(blocked._id,'APPROVED',{expectedVersion:blocked.__v},f.context),
        login({name:f.employee.name,password:'g08-test-password',device:{},fingerprint:'g10-new-'+f.actorId},f.context)
      ]);
      expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
      expect(results.find(r=>r.status==='rejected').reason.code).toBe('MAX_DEVICES_EXCEEDED');
      expect(await EmployeeDevice.countDocuments({employeeId:f.actorId,status:{$in:['APPROVED','PENDING']}})).toBe(5);
    }finally{await mongoose.connection.db.collection('loginattempts').deleteMany({employeeId:f.actorId});await f.dispose();}
  });

});
