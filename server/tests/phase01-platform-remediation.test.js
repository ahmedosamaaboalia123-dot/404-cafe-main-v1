import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import {
  getMongoHealth,
  setMongoTopologyStateForTests
} from '../src/platform/database/mongoose.js';
import {
  getActiveTransactionCount,
  runInTransaction,
  waitForActiveTransactions
} from '../src/platform/database/transaction.js';
import { nextSequence } from '../src/platform/database/sequence.js';
import { OperationRequest } from '../src/platform/idempotency/operation-request.model.js';
import {
  beginOperation,
  completeOperation,
  hashCanonicalRequest,
  renewOperationLease
} from '../src/platform/idempotency/idempotency.service.js';
import { inspectStaleOperations } from '../src/platform/idempotency/operation-reconciliation.js';
import { idempotentAsyncHandler } from '../src/platform/http/idempotent-handler.js';
import { responseTimeout } from '../src/platform/http/response-timeout.js';
import { errorHandler } from '../src/platform/http/error-handler.js';
import { sendSuccess } from '../src/platform/http/response.js';
import {
  claimOutboxBatch,
  computeRetryDelayMs,
  createWorkerId,
  markPublished,
  moveToDeadLetter,
  scheduleRetry
} from '../src/platform/events/outbox-publisher.js';
import { createEventBus } from '../src/platform/events/event-bus.js';
import { tickOutbox } from '../src/jobs/outbox.job.js';
import { startWorkers } from '../src/jobs/worker-runner.js';
import { tickReportExports } from '../src/jobs/exports.job.js';
import { withJobLease } from '../src/platform/jobs/job-lease.js';
import {
  createLifecycleGate,
  createRuntimeLifecycle,
  LIFECYCLE_STATES
} from '../src/platform/runtime/lifecycle.js';
import { createHealthRouter } from '../src/routes/health.routes.js';
import { shutdown } from '../src/bootstrap.js';
import { checkAutoClosedShifts } from '../scripts/verify-data-integrity.js';

function makeMockSession({ withTransactionImpl, endSessionImpl, hasEnded = false } = {}) {
  const session = {
    hasEnded,
    inTransaction: vi.fn(() => true),
    withTransaction: vi.fn(
      withTransactionImpl ??
        (async (fn) => {
          return fn();
        })
    ),
    endSession: vi.fn(endSessionImpl ?? (async () => {
      session.hasEnded = true;
    }))
  };
  return session;
}

afterEach(() => {
  setMongoTopologyStateForTests(null);
});

describe('Phase 01 — WP-A: Transaction Integrity', () => {
  it('refuses standalone fallback by default when transactions are unsupported', async () => {
    const unsupportedErr = Object.assign(
      new Error('Transaction numbers are only allowed on a replica set member or mongos'),
      { code: 20 }
    );
    const session = makeMockSession({
      withTransactionImpl: async () => {
        throw unsupportedErr;
      }
    });

    await expect(
      runInTransaction(async () => 'should-not-run', {
        startSession: async () => session
      })
    ).rejects.toMatchObject({
      code: 'TRANSACTIONS_UNAVAILABLE',
      status: 503
    });
  });

  it('strictly forbids standalone fallback in production even if explicitly requested', async () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const unsupportedErr = Object.assign(
        new Error('Transaction numbers are only allowed on a replica set member or mongos'),
        { code: 20 }
      );
      const session = makeMockSession({
        withTransactionImpl: async () => {
          throw unsupportedErr;
        }
      });

      await expect(
        runInTransaction(async () => 'should-not-run', {
          allowStandaloneFallback: true,
          startSession: async () => session
        })
      ).rejects.toMatchObject({
        code: 'TRANSACTIONS_UNAVAILABLE',
        status: 503
      });
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('allows explicit standalone fallback in non-production environments', async () => {
    const unsupportedErr = Object.assign(
      new Error('Transaction numbers are only allowed on a replica set member or mongos'),
      { code: 20 }
    );
    const session = makeMockSession({
      withTransactionImpl: async () => {
        throw unsupportedErr;
      }
    });

    const result = await runInTransaction(
      async ({ session: s }) => ({ ran: true, s }),
      {},
      {
        allowStandaloneFallback: true,
        startSession: async () => session
      }
    );
    expect(result).toEqual({ ran: true, s: null });
  });

  it('reuses caller-owned active session without starting or ending a nested session', async () => {
    const callerSession = makeMockSession();
    const startSession = vi.fn();

    const result = await runInTransaction(
      async ({ session }) => session,
      { session: callerSession },
      { startSession }
    );

    expect(result).toBe(callerSession);
    expect(startSession).not.toHaveBeenCalled();
    expect(callerSession.endSession).not.toHaveBeenCalled();
  });

  it('rejects an already-ended caller session', async () => {
    const endedSession = makeMockSession({ hasEnded: true });
    await expect(
      runInTransaction(async () => 'nope', { session: endedSession })
    ).rejects.toMatchObject({ code: 'TRANSACTION_SESSION_INVALID' });
  });

  it('never blindly reruns on UnknownTransactionCommitResult and returns 503 UNKNOWN_OPERATION_OUTCOME', async () => {
    const unknownCommitErr = Object.assign(new Error('network blip during commit'), {
      hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult'
    });
    const session = makeMockSession({
      withTransactionImpl: async (fn) => {
        await fn();
        throw unknownCommitErr;
      }
    });
    const callback = vi.fn(async () => 'written');

    await expect(
      runInTransaction(callback, {}, { startSession: async () => session, maxAttempts: 3 })
    ).rejects.toMatchObject({
      code: 'UNKNOWN_OPERATION_OUTCOME',
      status: 503,
      retryable: false
    });
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('resolves UnknownTransactionCommitResult via resolveUnknownCommit hook when provided', async () => {
    const unknownCommitErr = Object.assign(new Error('commit uncertain'), {
      hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult'
    });
    const session = makeMockSession({
      withTransactionImpl: async (fn) => {
        await fn();
        throw unknownCommitErr;
      }
    });

    const result = await runInTransaction(
      async () => 'written',
      {},
      {
        startSession: async () => session,
        resolveUnknownCommit: async () => ({ reconciled: true })
      }
    );
    expect(result).toEqual({ reconciled: true });
  });

  it('propagates session into nextSequence', async () => {
    const findOneAndUpdate = vi.fn(async () => ({ value: 42 }));
    const fakeSession = { id: 'sess-1' };
    const value = await nextSequence('order', {
      session: fakeSession,
      sequenceModel: { findOneAndUpdate }
    });
    expect(value).toBe(42);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'order' },
      { $inc: { value: 1 } },
      expect.objectContaining({ session: fakeSession })
    );
  });

  it('reports DOWN in getMongoHealth when transactions are required on standalone topology', () => {
    setMongoTopologyStateForTests({
      checked: true,
      supportsTransactions: false,
      topologyType: 'standalone'
    });
    const health = getMongoHealth({ requireTransactions: true });
    expect(health.status).toBe('DOWN');
  });
});

describe('Phase 01 — WP-B: Idempotency Persistence, Fencing & Atomic Completion', () => {
  it('uses a partial TTL index on expiresAt for terminal states only (never unconditional createdAt)', () => {
    const indexes = OperationRequest.schema.indexes();
    const unconditionalCreatedAtTtl = indexes.find(
      ([keys, opts]) => keys.createdAt === 1 && opts.expireAfterSeconds !== undefined && !opts.partialFilterExpression
    );
    expect(unconditionalCreatedAtTtl).toBeUndefined();

    const partialTerminalTtl = indexes.find(
      ([keys, opts]) =>
        keys.expiresAt === 1 &&
        opts.expireAfterSeconds === 0 &&
        opts.partialFilterExpression?.status?.$in?.includes('COMPLETED') &&
        opts.partialFilterExpression?.status?.$in?.includes('FAILED')
    );
    expect(partialTerminalTtl).toBeDefined();
  });

  it('keeps requestHash immutable and rejects mismatched payload even when record is FAILED', async () => {
    const failedDoc = {
      _id: 'op-1',
      status: 'FAILED',
      requestHash: hashCanonicalRequest({ total: 100 }),
      leaseOwner: 'owner-1',
      fencingToken: 1
    };
    const model = {
      findOne: vi.fn(async () => failedDoc)
    };

    await expect(
      beginOperation(
        {
          actorId: 'u1',
          scope: 'orders.create',
          key: 'k1',
          requestHash: hashCanonicalRequest({ total: 999 })
        },
        { operationModel: model }
      )
    ).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
      status: 409
    });
  });

  it('transitions expired PROCESSING lease to UNKNOWN_OUTCOME instead of blindly reclaiming', async () => {
    const reqHash = hashCanonicalRequest({ amount: 100 });
    const expiredDoc = {
      _id: 'op-expired',
      status: 'PROCESSING',
      requestHash: reqHash,
      leaseOwner: 'crashed-worker',
      leaseUntil: new Date(Date.now() - 10_000),
      fencingToken: 2
    };

    const findOneAndUpdate = vi.fn(async () => ({ ...expiredDoc, status: 'UNKNOWN_OUTCOME' }));
    const model = {
      findOne: vi.fn(async () => expiredDoc),
      findOneAndUpdate
    };

    const result = await beginOperation(
      {
        actorId: 'u1',
        scope: 'payments.record',
        key: 'k-exp',
        requestHash: reqHash
      },
      { operationModel: model }
    );
    expect(result).toMatchObject({
      state: 'UNKNOWN_OUTCOME',
      operation: expect.objectContaining({ status: 'UNKNOWN_OUTCOME' })
    });
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'op-expired', status: 'PROCESSING', fencingToken: 2 }),
      expect.objectContaining({ $set: expect.objectContaining({ status: 'UNKNOWN_OUTCOME' }) }),
      expect.anything()
    );
  });

  it('enforces ownership/fencing on completeOperation and throws 409 OPERATION_OWNERSHIP_LOST when lost', async () => {
    const model = {
      findOneAndUpdate: vi.fn(async () => null)
    };
    await expect(
      completeOperation(
        'op-1',
        { status: 200, payload: { ok: true } },
        { operationModel: model, leaseOwner: 'stale-owner', fencingToken: 1 }
      )
    ).rejects.toMatchObject({
      code: 'OPERATION_OWNERSHIP_LOST',
      status: 409
    });
  });

  it('renews lease only when leaseOwner and fencingToken match', async () => {
    const model = {
      findOneAndUpdate: vi.fn(async () => null)
    };
    await expect(
      renewOperationLease(
        'op-1',
        30_000,
        { operationModel: model, leaseOwner: 'stale', fencingToken: 1 }
      )
    ).rejects.toMatchObject({
      code: 'OPERATION_OWNERSHIP_LOST',
      status: 409
    });
  });

  it('runs handler and completeOperation inside one shared transaction in idempotentAsyncHandler', async () => {
    const session = makeMockSession();
    const seenSessions = [];
    const { getRequestContext } = await import('../src/platform/context/request-context.js');

    const operationModel = {
      findOne: vi.fn(async () => null),
      create: vi.fn(async ([doc]) => [{ _id: 'op-atomic', ...doc, fencingToken: 1 }]),
      findOneAndUpdate: vi.fn(async (_filter, _update, opts) => {
        seenSessions.push(opts?.session);
        return { _id: 'op-atomic', status: 'COMPLETED' };
      })
    };

    const app = express();
    app.use(express.json());
    app.post(
      '/test-atomic',
      (req, _res, next) => {
        req.auth = { actorId: 'user-1' };
        next();
      },
      idempotentAsyncHandler(
        'test.atomic',
        async (_req, res) => {
          seenSessions.push(getRequestContext().session);
          res.status(201).json({ ok: true, data: { created: true } });
        },
        {
          startSession: async () => session,
          operationModel
        }
      )
    );
    app.use(errorHandler);

    const res = await request(app)
      .post('/test-atomic')
      .set('Idempotency-Key', 'atomic-key-1')
      .send({ x: 1 })
      .expect(201);
    expect(res.body.data).toEqual({ created: true });
    // 1) transactional write fence, 2) business handler, 3) completeOperation — all on same session
    expect(seenSessions).toHaveLength(3);
    expect(seenSessions[0]).toBe(session);
    expect(seenSessions[1]).toBe(session);
    expect(seenSessions[2]).toBe(session);
  });

  it('inspectStaleOperations returns read-only diagnostics without mutating records', async () => {
    const model = {
      find: () => ({
        sort: () => ({
          limit: () => ({
            select: () => ({
              lean: async () => [
                { _id: 'op-1', key: 'k1', method: 'POST', route: '/orders', principalId: 'u1', status: 'UNKNOWN_OUTCOME' }
              ]
            })
          })
        })
      }),
      countDocuments: async () => 1
    };
    const report = await inspectStaleOperations({ OperationModel: model });
    expect(report.totalStaleOrUnknown).toBe(1);
    expect(report.records[0]).toMatchObject({ id: 'op-1', status: 'UNKNOWN_OUTCOME' });
  });
});

describe('Phase 01 — WP-C: HTTP Deadlines & Response Ownership', () => {
  it('defaults HTTP_REQUEST_TIMEOUT_MS to 15000ms instead of 1000ms', () => {
    const config = loadEnv({
      NODE_ENV: 'test',
      MONGODB_URI: 'mongodb://localhost:27017/test'
    });
    expect(config.http.requestTimeoutMs).toBe(15000);
  });

  it('returns 503 UNKNOWN_OPERATION_OUTCOME (non-retryable) when a POST mutation exceeds deadline', async () => {
    const app = express();
    app.use(responseTimeout(20));
    app.post('/slow-mutation', async (_req, res) => {
      await new Promise((r) => setTimeout(r, 60));
      sendSuccess(res, { late: true });
    });
    app.use(errorHandler);

    const res = await request(app)
      .post('/slow-mutation')
      .set('Idempotency-Key', 'mut-key-1')
      .expect(503);

    expect(res.body.error.code).toBe('UNKNOWN_OPERATION_OUTCOME');
    expect(res.body.error.retryable).toBe(false);
    expect(res.body.error.details.unknownOutcome).toBe(true);
    expect(res.body.error.messageAr).not.toBe('حدث خطأ داخلي');
  });

  it('returns 503 REQUEST_TIMEOUT (retryable) when a GET read exceeds deadline', async () => {
    const app = express();
    app.use(responseTimeout(20));
    app.get('/slow-read', async (_req, res) => {
      await new Promise((r) => setTimeout(r, 60));
      sendSuccess(res, { late: true });
    });
    app.use(errorHandler);

    const res = await request(app).get('/slow-read').expect(503);
    expect(res.body.error.code).toBe('REQUEST_TIMEOUT');
    expect(res.body.error.retryable).toBe(true);
  });
});

describe('Phase 01 — WP-E: Outbox Fencing & Event Bus Deduplication', () => {
  it('generates unique worker IDs per call', () => {
    const a = createWorkerId('outbox');
    const b = createWorkerId('outbox');
    expect(a).not.toBe(b);
  });

  it('repeats all eligibility predicates in claimOutboxBatch findOneAndUpdate and increments fencingToken', async () => {
    const findOneAndUpdate = vi.fn(async (_filter, _update) => ({
      _id: 'evt-1',
      status: 'PROCESSING',
      leaseOwner: 'w-1',
      fencingToken: 1,
      attempts: 1
    }));
    const model = {
      find: () => ({
        sort: () => ({
          limit: async () => [{ _id: 'evt-1' }]
        })
      }),
      findOneAndUpdate
    };

    const batch = await claimOutboxBatch({ workerId: 'w-1', limit: 5 }, { outboxModel: model });
    expect(batch).toHaveLength(1);
    const [filter, update] = findOneAndUpdate.mock.calls[0];
    expect(filter.status).toEqual({ $in: ['PENDING', 'PROCESSING'] });
    expect(filter.nextAttemptAt).toBeDefined();
    expect(update.$inc).toEqual({ attempts: 1, fencingToken: 1 });
  });

  it('fences markPublished, scheduleRetry, and moveToDeadLetter by status, leaseOwner, and fencingToken', async () => {
    const findOneAndUpdate = vi.fn(async () => null);
    const model = { findOneAndUpdate };

    const m = await markPublished('e1', { outboxModel: model, leaseOwner: 'w1', fencingToken: 3 });
    const r = await scheduleRetry('e1', new Error('fail'), { outboxModel: model, leaseOwner: 'w1', fencingToken: 3 });
    const d = await moveToDeadLetter('e1', new Error('fatal'), { outboxModel: model, leaseOwner: 'w1', fencingToken: 3 });

    expect(m).toBeNull();
    expect(r).toBeNull();
    expect(d).toBeNull();
    expect(findOneAndUpdate).toHaveBeenCalledTimes(3);
    for (const call of findOneAndUpdate.mock.calls) {
      expect(call[0]).toMatchObject({ _id: 'e1', status: 'PROCESSING', leaseOwner: 'w1', fencingToken: 3 });
    }
  });

  it('does not count published in tickOutbox when markPublished returns null (ownership lost)', async () => {
    const result = await tickOutbox({
      outboxJobsPort: {
        claim: async () => [{ _id: 'e1', leaseOwner: 'w1', fencingToken: 2, attempts: 1 }],
        publish: async () => {},
        fanout: async () => {},
        mark: async () => null
      }
    });
    expect(result).toMatchObject({ claimed: 1, published: 0, ownershipLost: 1 });
  });

  it('uses bounded exponential backoff in computeRetryDelayMs', () => {
    const d1 = computeRetryDelayMs(1, { baseMs: 5000, maxMs: 300000, jitterMs: 0 });
    const d3 = computeRetryDelayMs(3, { baseMs: 5000, maxMs: 300000, jitterMs: 0 });
    const d20 = computeRetryDelayMs(20, { baseMs: 5000, maxMs: 300000, jitterMs: 0 });
    expect(d1).toBe(5000);
    expect(d3).toBe(20000);
    expect(d20).toBe(300000);
  });

  it('deduplicates handlers registered on both specific eventType and wildcard *', async () => {
    const bus = createEventBus();
    const handler = vi.fn();
    bus.subscribe('order.created', handler);
    bus.subscribe('*', handler);
    await bus.publish({ eventType: 'order.created' });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('Phase 01 — WP-F: Background Worker Reliability', () => {
  it('prevents overlapping executions for slow workers and drains on async stop()', async () => {
    let active = 0;
    let maxConcurrent = 0;
    let completed = 0;

    const workers = startWorkers(
      [
        {
          name: 'slow-job',
          intervalMs: 5,
          runOnStart: true,
          run: async () => {
            active += 1;
            maxConcurrent = Math.max(maxConcurrent, active);
            await new Promise((r) => setTimeout(r, 35));
            active -= 1;
            completed += 1;
          }
        }
      ],
      { logger: { error: () => {} } }
    );

    await new Promise((r) => setTimeout(r, 50));
    const drainResult = await workers.stop({ timeoutMs: 500 });
    expect(maxConcurrent).toBe(1);
    expect(drainResult.drained).toBe(true);
    expect(active).toBe(0);
    expect(completed).toBeGreaterThanOrEqual(1);
  });

  it('atomically claims queued report exports so concurrent workers skip already-claimed jobs', async () => {
    const process = vi.fn(async () => ({}));
    let claimedOnce = false;
    const context = {
      exportsJobsModels: {
        ReportExport: {
          find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [{ _id: 'exp-1' }] }) }) }),
          findOneAndUpdate: async () => {
            if (claimedOnce) return null;
            claimedOnce = true;
            return { _id: 'exp-1', status: 'PROCESSING' };
          },
          findByIdAndUpdate: async () => ({})
        }
      },
      exportsJobsPort: { process }
    };

    const [r1, r2] = await Promise.all([tickReportExports(context), tickReportExports(context)]);
    expect(process).toHaveBeenCalledTimes(1);
    expect(r1.processed + r2.processed).toBe(1);
    expect(r1.skipped + r2.skipped).toBe(1);
  });

  it('skips distributed job execution when another instance holds the lease', async () => {
    const JobLeaseModel = {
      findOneAndUpdate: vi.fn(async () => {
        const err = new Error('dup');
        err.code = 11000;
        throw err;
      }),
      deleteOne: vi.fn()
    };
    const work = vi.fn();
    const outcome = await withJobLease('shift-warnings', work, { JobLeaseModel });
    expect(outcome).toEqual({ skipped: true, reason: 'LEASE_HELD' });
    expect(work).not.toHaveBeenCalled();
  });
});

describe('Phase 01 — WP-G, H, I: Lifecycle Readiness, Auto-Close Removal & Shutdown', () => {
  it('blocks mutations during STARTING and DRAINING while keeping /health/live UP', async () => {
    const lifecycle = createRuntimeLifecycle(LIFECYCLE_STATES.STARTING);
    const app = express();
    app.use(
      createHealthRouter({
        healthProbe: async () => ({ mongodb: { status: 'UP', required: true } }),
        buildInfo: { apiVersion: 'v1' },
        lifecycle
      })
    );
    app.use('/api/v1', createLifecycleGate(lifecycle));
    app.post('/api/v1/orders', (_req, res) => sendSuccess(res, { ok: true }));
    app.use(errorHandler);

    await request(app).get('/health/live').expect(200);
    await request(app).get('/health/ready').expect(503);
    const startMut = await request(app).post('/api/v1/orders').expect(503);
    expect(startMut.body.error.code).toBe('SERVICE_NOT_READY');

    lifecycle.setState(LIFECYCLE_STATES.READY);
    await request(app).get('/health/ready').expect(200);
    await request(app).post('/api/v1/orders').expect(200);

    lifecycle.setState(LIFECYCLE_STATES.DRAINING);
    await request(app).get('/health/ready').expect(503);
    const drainMut = await request(app).post('/api/v1/orders').expect(503);
    expect(drainMut.body.error.code).toBe('SERVICE_DRAINING');
  });

  it('executes shutdown in safe order: DRAINING -> workers.stop -> detachSocket -> server.close -> STOPPED', async () => {
    const order = [];
    const lifecycle = createRuntimeLifecycle(LIFECYCLE_STATES.READY);
    const origSetState = lifecycle.setState.bind(lifecycle);
    lifecycle.setState = (next, opts) => {
      order.push(`state:${next}`);
      return origSetState(next, opts);
    };

    const runtime = {
      lifecycle,
      config: { http: { shutdownGraceMs: 2000 } },
      workers: {
        stop: async () => {
          order.push('workers.stop');
        }
      },
      detachSocket: async () => {
        order.push('detachSocket');
      },
      server: {
        listening: true,
        close: (cb) => {
          order.push('server.close');
          cb();
        }
      }
    };

    await shutdown(runtime, 'SIGTERM');
    expect(order).toEqual([
      'state:DRAINING',
      'workers.stop',
      'detachSocket',
      'server.close',
      'state:STOPPED'
    ]);
  });

  it('tracks active transaction count and resolves waitForActiveTransactions cleanly', async () => {
    expect(getActiveTransactionCount()).toBe(0);
    const result = await waitForActiveTransactions(50);
    expect(result).toEqual({ drained: true, remaining: 0 });
  });

  it('detects historical auto-closed cash drawer shifts read-only without mutating them', async () => {
    const model = {
      countDocuments: async () => 2,
      find: () => ({
        sort: () => ({
          limit: () => ({
            select: () => ({
              lean: async () => [
                { _id: 'sh1', shiftNo: 'SH-001', reconciliationStatus: 'MATCHED' }
              ]
            })
          })
        })
      })
    };
    const report = await checkAutoClosedShifts({ CashDrawerShift: model });
    expect(report.count).toBe(2);
    expect(report.samples[0]).toMatchObject({ shiftId: 'sh1', shiftNo: 'SH-001' });
  });
});
