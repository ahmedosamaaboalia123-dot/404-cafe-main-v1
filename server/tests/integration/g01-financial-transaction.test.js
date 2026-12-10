import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runInTransaction } from '../../src/platform/database/transaction.js';
import { getRequestContext } from '../../src/platform/context/request-context.js';
import { createCashTransaction } from '../../src/modules/drawer/drawer.service.js';
import { CashDrawerShift, CashDrawerTransaction } from '../../src/modules/drawer/drawer.models.js';
import { OutboxEvent } from '../../src/platform/events/outbox-event.model.js';
import { OperationRequest } from '../../src/platform/idempotency/operation-request.model.js';
import { assertOperationOwnershipInTransaction, beginOperation, completeOperation, failOperation, releaseOperationKey, compactExpiredReplayPayloads } from '../../src/platform/idempotency/idempotency.service.js';
import { inspectOperationOutcome } from '../../src/platform/idempotency/operation-reconciliation.js';
import { up as preserveIdentities } from '../../src/migrations/006-g02-preserve-operation-identities.mjs';
import { idempotentAsyncHandler } from '../../src/platform/http/idempotent-handler.js';
import { errorHandler } from '../../src/platform/http/error-handler.js';
import { responseTimeout } from '../../src/platform/http/response-timeout.js';

// Never use application credentials. Opt in to a disposable, loopback-only replica set.
const enabled = process.env.G01_LIVE_TEST === '1';
const uri = 'mongodb://127.0.0.1:27017/?replicaSet=rs0';
const database = 'g01_test_' + randomUUID().replaceAll('-', '');
const id = () => new mongoose.Types.ObjectId();
const money = (value) => mongoose.Types.Decimal128.fromString(value);
const actorId = id();

async function fixture() {
  const unique = randomUUID();
  return CashDrawerShift.create({
    shiftNo: 'G01-' + unique, drawerKey: 'G01-' + unique,
    scopeId: id(), openingBalance: money('500'), totalCashIn: money('0'),
    totalCashOut: money('0'), netCashMovement: money('0'),
    expectedClosingBalance: money('500'), openedBy: actorId
  });
}
function movement(shift, sourceId = randomUUID()) {
  return {
    shiftId: shift._id, expectedVersion: shift.version,
    direction: 'IN', amount: '100', paymentMethod: 'CASH',
    sourceType: 'MANUAL', sourceId, accountingClass: 'OTHER_INCOME',
    description: 'G01 synthetic test'
  };
}
async function assertState(shift, balance, count) {
  const persisted = await CashDrawerShift.findById(shift._id);
  expect(Number(persisted.expectedClosingBalance.toString())).toBe(balance);
  expect(persisted.transactionCount).toBe(count);
  expect(await CashDrawerTransaction.countDocuments({ shiftId: shift._id })).toBe(count);
  expect(await OutboxEvent.countDocuments({ aggregateId: String(shift._id), eventType: 'drawer.cash-movement-recorded' })).toBe(count);
}
function appFor(shift, input, afterWrite = async () => {}) {
  const app = express();
  app.use(express.json());
  app.use(responseTimeout(5000));
  app.use((req, _res, next) => { req.auth = { actorId: String(actorId) }; next(); });
  app.post('/cash', idempotentAsyncHandler('g01.drawer.cash', async (req, res) => {
    const result = await createCashTransaction(input, { actorId, operationRequestId: req.operationRequestId });
    await afterWrite();
    res.status(201).json({ ok: true, data: { transactionId: String(result.transaction._id), shiftId: String(shift._id) } });
  }));
  app.use(errorHandler);
  return app;
}

describe.skipIf(!enabled)('G01 real replica-set financial transaction integration', () => {
  beforeAll(async () => {
    await mongoose.connect(uri, { dbName: database, autoIndex: false, serverSelectionTimeoutMS: 10000 });
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    expect(hello.setName).toBe('rs0');
    for (const model of [CashDrawerShift, CashDrawerTransaction, OutboxEvent, OperationRequest]) {
      await model.createCollection();
      await model.createIndexes();
    }
  }, 30000);
  afterAll(async () => {
    try {
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === database && /^g01_test_[a-f0-9]{32}$/.test(database)) {
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
    }
  }, 30000);

  it('commits real shift, ledger movement and outbox together through inherited transaction', async () => {
    const shift = await fixture();
    await runInTransaction(async (tx) => {
      expect(tx.session.inTransaction()).toBe(true);
      expect(getRequestContext().session).toBe(tx.session);
      await createCashTransaction(movement(shift), { actorId });
    }, {}, { protectedMutation: true });
    await assertState(shift, 600, 1);
  }, 20000);

  it('rolls back real balance, ledger and outbox when outer transaction fails', async () => {
    const shift = await fixture();
    await expect(runInTransaction(async () => {
      await createCashTransaction(movement(shift), { actorId });
      throw new Error('G01_FORCED_ROLLBACK');
    }, {}, { protectedMutation: true })).rejects.toThrow('G01_FORCED_ROLLBACK');
    await assertState(shift, 500, 0);
  }, 20000);

  it('rejects a stale explicit version without creating a second ledger entry', async () => {
    const shift = await fixture();
    await createCashTransaction(movement(shift), { actorId });
    await expect(createCashTransaction(movement(shift), { actorId })).rejects.toMatchObject({ code: 'DRAWER_SHIFT_VERSION_CONFLICT' });
    await assertState(shift, 600, 1);
  }, 20000);

  it('commits business effects and idempotent response together, including concurrent identical requests', async () => {
    const shift = await fixture();
    const key = randomUUID();
    const app = appFor(shift, movement(shift));
    const send = () => request(app).post('/cash').set('Idempotency-Key', key).send({ intent: 'same' });
    const results = await Promise.all([send(), send()]);
    expect(results.some((r) => r.status === 201)).toBe(true);
    for (const r of results) {
      expect([201, 409]).toContain(r.status);
      if (r.status === 409) expect(r.body.error.code).toBe('OPERATION_IN_PROGRESS');
    }
    const replay = await send();
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(results.find((r) => r.status === 201).body);
    const operation = await OperationRequest.findOne({ actorId: String(actorId), scope: 'g01.drawer.cash', key });
    expect(operation.status).toBe('COMPLETED');
    expect(operation.responsePayload.data.transactionId).toBe(replay.body.data.transactionId);
    await assertState(shift, 600, 1);
  }, 20000);

  it('rolls back business effects when an idempotent handler fails after the financial write', async () => {
    const shift = await fixture();
    const key = randomUUID();
    const app = appFor(shift, movement(shift), async () => { throw new Error('G01_AFTER_WRITE'); });
    await request(app).post('/cash').set('Idempotency-Key', key).send({ intent: 'rollback' }).expect(500);
    const op = await OperationRequest.findOne({ actorId: String(actorId), scope: 'g01.drawer.cash', key });
    expect(op.status).toBe('FAILED');
    expect(op.failureProof).toBe('TRANSACTION_ABORTED');
    expect(op.expiresAt).toBeNull();
    await assertState(shift, 500, 0);
  }, 20000);

  it('G02 preserves a live owner after expiration even when a competitor requests reclaim', async () => {
    const input = { actorId: String(actorId), scope: 'g02.test', key: randomUUID(), requestHash: 'original', leaseMs: 1000 };
    const reserved = await beginOperation(input);
    const ctx = { leaseOwner: reserved.leaseOwner, fencingToken: reserved.operation.fencingToken };
    await runInTransaction(async ({ session }) => {
      await assertOperationOwnershipInTransaction(reserved.operation._id, { ...ctx, session });
      const competing = await beginOperation({ ...input, allowExpiredLeaseReclaim: true }, { now: new Date(Date.now() + 5000) });
      expect(competing.state).toBe('UNKNOWN_OUTCOME');
      expect(competing.operation.status).toBe('PROCESSING');
      await completeOperation(reserved.operation._id, { status: 200, payload: { ok: true } }, { ...ctx, session });
    }, {}, { protectedMutation: true });
    expect((await beginOperation(input)).state).toBe('COMPLETED');
  });

  it('G02 retains legacy failed identities and blocks retries without proof', async () => {
    const input = { actorId: String(actorId), scope: 'g02.legacy', key: randomUUID(), requestHash: 'original' };
    const reserved = await beginOperation(input);
    await OperationRequest.updateOne({ _id: reserved.operation._id }, {
      $set: { status: 'FAILED', permanentDeduplication: false, expiresAt: new Date(Date.now() + 86400000), errorSnapshot: { retryable: true } }
    });
    await preserveIdentities({ connection: mongoose.connection });
    const result = await beginOperation({ ...input, allowRetryOnFailed: true });
    expect(result.state).toBe('UNKNOWN_OUTCOME');
    expect(result.operation.permanentDeduplication).toBe(true);
    expect(result.operation.expiresAt).toBeNull();
    expect((await inspectOperationOutcome(result.operation)).classification).toBe('MANUAL_REVIEW_REQUIRED');
    await expect(beginOperation({ ...input, requestHash: 'changed' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('G02 permits explicit retry only after proven rollback and fences the previous owner', async () => {
    const input = { actorId: String(actorId), scope: 'g02.retry', key: randomUUID(), requestHash: 'original' };
    const first = await beginOperation(input);
    const ctx = { leaseOwner: first.leaseOwner, fencingToken: first.operation.fencingToken };
    await failOperation(first.operation._id, { retryable: true }, { ...ctx, failureProof: 'TRANSACTION_ABORTED' });
    const next = await beginOperation({ ...input, allowRetryOnFailed: true });
    expect(next.state).toBe('NEW');
    expect(next.operation.fencingToken).toBeGreaterThan(ctx.fencingToken);
    await expect(completeOperation(first.operation._id, { status: 200, payload: {} }, ctx)).rejects.toMatchObject({ code: 'OPERATION_OWNERSHIP_LOST' });
    await releaseOperationKey(next.operation._id, { leaseOwner: next.leaseOwner, fencingToken: next.operation.fencingToken });
    expect((await beginOperation(input)).state).toBe('UNKNOWN_OUTCOME');
    expect(await OperationRequest.countDocuments({ _id: first.operation._id })).toBe(1);
  });

  it('G02 records uncertain external effects without permitting repeat execution', async () => {
    const app = express();
    let executions = 0;
    app.use(express.json());
    app.use((req, _res, next) => { req.auth = { actorId: String(actorId) }; next(); });
    app.post('/external', idempotentAsyncHandler('g02.external', async () => {
      executions += 1;
      throw new Error('Provider response lost');
    }, { executionClass: 'EXTERNAL_EFFECT_STAGED', allowRetryOnFailed: true }));
    app.use(errorHandler);
    const key = randomUUID();
    const send = () => request(app).post('/external').set('Idempotency-Key', key).send({ intent: 'same' });
    expect((await send()).body.error.code).toBe('UNKNOWN_OPERATION_OUTCOME');
    expect((await send()).body.error.code).toBe('UNKNOWN_OPERATION_OUTCOME');
    expect(executions).toBe(1);
    const op = await OperationRequest.findOne({ actorId: String(actorId), scope: 'g02.external', key });
    expect(op.status).toBe('UNKNOWN_OUTCOME');
    expect(op.expiresAt).toBeNull();
  }, 20000);

  it('G02 compacts expired responses without losing request identity', async () => {
    const input = { actorId: String(actorId), scope: 'g02.compact', key: randomUUID(), requestHash: 'original' };
    const first = await beginOperation(input);
    await completeOperation(first.operation._id, { status: 200, payload: { ok: true } }, {
      leaseOwner: first.leaseOwner, fencingToken: first.operation.fencingToken, completedRetentionMs: 1, permanentDeduplication: false
    });
    await compactExpiredReplayPayloads({ now: new Date(Date.now() + 5000) });
    const result = await beginOperation(input);
    expect(result.state).toBe('COMPLETED');
    expect(result.operation.responsePayloadCompacted).toBe(true);
    expect(result.operation.expiresAt).toBeNull();
    await expect(beginOperation({ ...input, requestHash: 'changed' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('aborts before commit when the deadline expires after real financial writes', async () => {
    const shift = await fixture();
    const controller = new AbortController();
    await expect(runInTransaction(async () => {
      await createCashTransaction(movement(shift), { actorId });
      controller.abort();
    }, {}, { signal: controller.signal, protectedMutation: true })).rejects.toMatchObject({ code: 'REQUEST_ABORTED' });
    await assertState(shift, 500, 0);
  }, 20000);
});
