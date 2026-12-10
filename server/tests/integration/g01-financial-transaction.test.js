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
    await assertState(shift, 500, 0);
  }, 20000);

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
