import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import {
  classifyInheritedSession,
  extractDuplicateIndexName,
  getPendingDrainWaiterCount,
  isDuplicateIndexRetryable,
  runInTransaction,
  waitForActiveTransactions
} from '../src/platform/database/transaction.js';
import { OperationRequest } from '../src/platform/idempotency/operation-request.model.js';
import {
  applyAdministrativeReconciliation,
  compactExpiredReplayPayloads,
  completeOperation,
  failOperation,
  markOperationUnknownOutcome,
  releaseOperationKey,
  renewOperationLease
} from '../src/platform/idempotency/idempotency.service.js';
import {
  inspectOperationOutcome,
  inspectStaleOperations,
  RECOVERY_CLASS,
  repairOperationFromEvidence
} from '../src/platform/idempotency/operation-reconciliation.js';
import { createOperationRecoveryRouter } from '../src/platform/idempotency/operation-recovery.routes.js';
import {
  EXECUTION_CLASS,
  idempotentAsyncHandler
} from '../src/platform/http/idempotent-handler.js';
import { errorHandler } from '../src/platform/http/error-handler.js';
import {
  acquireJobLease,
  releaseJobLease,
  renewJobLease,
  withJobLease
} from '../src/platform/jobs/job-lease.js';
import {
  createRuntimeLifecycle,
  LIFECYCLE_STATES
} from '../src/platform/runtime/lifecycle.js';
import {
  verifyCollectionIndexes,
  verifyDatabaseReadiness
} from '../src/platform/runtime/readiness-verifier.js';
import { shutdown } from '../src/bootstrap.js';

function activeMockSession(overrides = {}) {
  return {
    hasEnded: false,
    inTransaction: vi.fn(() => true),
    withTransaction: vi.fn(async (fn) => fn()),
    endSession: vi.fn(async () => {}),
    ...overrides
  };
}

describe('Phase 01.1 — TX01–TX10: Transaction Session Ownership & Execution Classification', () => {
  it('TX01: reuses valid active inherited session without ending it', async () => {
    const sess = activeMockSession();
    const res = await runInTransaction(async ({ session, ownsTransaction }) => ({ session, ownsTransaction }), {
      session: sess
    });
    expect(res.session).toBe(sess);
    expect(res.ownsTransaction).toBe(false);
    expect(sess.endSession).not.toHaveBeenCalled();
  });

  it('TX02: rejects inactive inherited session (inTransaction() === false)', async () => {
    const inactive = activeMockSession({ inTransaction: vi.fn(() => false) });
    expect(classifyInheritedSession(inactive)).toBe('INACTIVE_SESSION');
    await expect(
      runInTransaction(async () => 'nope', { session: inactive })
    ).rejects.toMatchObject({ code: 'TRANSACTION_SESSION_INACTIVE', status: 503 });
  });

  it('TX03 & TX04: rejects ended session and invalid non-session objects', async () => {
    const ended = activeMockSession({ hasEnded: true });
    await expect(runInTransaction(async () => 'nope', { session: ended })).rejects.toMatchObject({
      code: 'TRANSACTION_SESSION_INVALID'
    });
    await expect(
      runInTransaction(async () => 'nope', { session: { bogus: true } })
    ).rejects.toMatchObject({ code: 'TRANSACTION_SESSION_INVALID' });
    await expect(runInTransaction(async () => 'nope', { session: 'not-a-session' })).rejects.toMatchObject({
      code: 'TRANSACTION_SESSION_INVALID'
    });
  });

  it('TX06 & TX07 & TX08: null session and DI operationModel cannot bypass transactional protection for protected mutations', async () => {
    await expect(
      runInTransaction(async () => 'nope', { session: null, protectedMutation: true }, { allowNonTransactional: true })
    ).rejects.toMatchObject({ code: 'TRANSACTIONS_UNAVAILABLE', status: 503 });

    // Providing operationModel WITHOUT startSession must NOT silently fall back to non-transactional!
    const business = vi.fn(async (_req, res) => res.status(201).json({ ok: true }));
    const opModel = {
      findOne: async () => null,
      create: async ([doc]) => [{ _id: 'op-1', ...doc }],
      findOneAndUpdate: async () => ({ _id: 'op-1', status: 'FAILED' })
    };
    const handler = idempotentAsyncHandler('payments.collect', business, {
      operationModel: opModel,
      startSession: async () => {
        throw Object.assign(new Error('Transaction numbers are only allowed on a replica set'), { code: 20 });
      }
    });
    const next = vi.fn();
    await handler(
      {
        body: { amount: '50' },
        params: {},
        query: {},
        auth: { actorId: 'emp-1' },
        get: (h) => (h.toLowerCase() === 'idempotency-key' ? 'key-tx08-123456' : undefined)
      },
      { locals: {}, headersSent: false, writableEnded: false },
      next
    );
    expect(business).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'TRANSACTIONS_UNAVAILABLE', status: 503 }));
    expect(EXECUTION_CLASS.TRANSACTIONAL_MUTATION).toBe('TRANSACTIONAL_MUTATION');
  });
});

describe('Phase 01.1 — OW01–OW10: Mandatory Operation Ownership & Fencing', () => {
  const model = { findOneAndUpdate: vi.fn(async () => null), deleteOne: vi.fn(async () => ({ deletedCount: 0 })) };

  it('OW01–OW03: rejects missing or malformed leaseOwner and fencingToken before touching DB', async () => {
    model.findOneAndUpdate.mockClear();
    await expect(completeOperation('op-1', { status: 200, payload: {} }, { operationModel: model })).rejects.toMatchObject({
      code: 'OPERATION_OWNERSHIP_REQUIRED',
      status: 409
    });
    await expect(
      failOperation('op-1', { code: 'ERR' }, { operationModel: model, leaseOwner: 'owner-1' })
    ).rejects.toMatchObject({ code: 'OPERATION_OWNERSHIP_REQUIRED' });
    await expect(
      renewOperationLease('op-1', 30_000, { operationModel: model, leaseOwner: 'owner-1', fencingToken: 0 })
    ).rejects.toMatchObject({ code: 'OPERATION_OWNERSHIP_REQUIRED' });
    await expect(
      markOperationUnknownOutcome('op-1', { code: 'UNK' }, { operationModel: model, leaseOwner: '', fencingToken: 1 })
    ).rejects.toMatchObject({ code: 'OPERATION_OWNERSHIP_REQUIRED' });
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('OW04–OW09: detects zero-match updates and rejects stale owners on complete, fail, unknown, and release', async () => {
    const staleCtx = { operationModel: model, leaseOwner: 'stale-owner', fencingToken: 1 };
    await expect(completeOperation('op-1', { status: 200, payload: {} }, staleCtx)).rejects.toMatchObject({
      code: 'OPERATION_OWNERSHIP_LOST'
    });
    await expect(failOperation('op-1', { code: 'ERR' }, staleCtx)).rejects.toMatchObject({
      code: 'OPERATION_OWNERSHIP_LOST'
    });
    await expect(markOperationUnknownOutcome('op-1', { code: 'UNK' }, staleCtx)).rejects.toMatchObject({
      code: 'OPERATION_OWNERSHIP_LOST'
    });
    await expect(releaseOperationKey('op-1', staleCtx)).rejects.toMatchObject({
      code: 'OPERATION_OWNERSHIP_LOST'
    });
  });

  it('OW10: administrative reconciliation requires explicit ADMIN_RECONCILIATION authority', async () => {
    await expect(
      applyAdministrativeReconciliation(
        'op-1',
        { expectedStatus: 'UNKNOWN_OUTCOME', expectedFencingToken: 1, nextStatus: 'COMPLETED' },
        { operationModel: model }
      )
    ).rejects.toMatchObject({ code: 'RECONCILIATION_AUTHORITY_REQUIRED', status: 403 });
  });
});

describe('Phase 01.1 — RT01–RT08: Permanent Duplicate Protection & Replay Compaction', () => {
  it('RT01–RT03: partial TTL index excludes permanent financial COMPLETED records and unresolved states', () => {
    const indexes = OperationRequest.schema.indexes();
    const ttlIdx = indexes.find(
      ([keys, opts]) => keys.expiresAt === 1 && opts.name === 'idx_operation_terminal_ttl'
    );
    expect(ttlIdx).toBeDefined();
    expect(ttlIdx[1].expireAfterSeconds).toBe(0);
    expect(ttlIdx[1].partialFilterExpression).toEqual({
      status: { $in: ['COMPLETED', 'FAILED'] },
      permanentDeduplication: false,
      expiresAt: { $type: 'date' }
    });
  });

  it('RT03 & RT05: compacting replay payload preserves permanent record and blocks duplicate execution', async () => {
    const updateMany = vi.fn(async () => ({ modifiedCount: 1 }));
    const opModel = {
      find: () => ({ select: () => ({ limit: () => ({ lean: async () => [{ _id: 'op-old' }] }) }) }),
      updateMany
    };
    const compacted = await compactExpiredReplayPayloads({ operationModel: opModel });
    expect(compacted).toEqual({ compacted: 1 });
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'COMPLETED', permanentDeduplication: true }),
      { $set: { responsePayload: null, responsePayloadCompacted: true } }
    );
  });
});

describe('Phase 01.1 — RC01–RC10 & P01-F15: Authoritative Reconciliation & Recovery Endpoint', () => {
  it('RC09: inspectStaleOperations projects actual OperationRequest schema fields (actorId, scope, key)', async () => {
    let selectedFields = null;
    const model = {
      find: () => ({
        sort: () => ({
          limit: () => ({
            select: (fields) => {
              selectedFields = fields;
              return {
                lean: async () => [
                  { _id: 'op-1', actorId: 'emp-1', scope: 'payments.collect', key: 'k1', status: 'UNKNOWN_OUTCOME' }
                ]
              };
            }
          })
        })
      }),
      countDocuments: async () => 1
    };
    const report = await inspectStaleOperations({ OperationModel: model });
    expect(selectedFields).toHaveProperty('actorId', 1);
    expect(selectedFields).toHaveProperty('scope', 1);
    expect(selectedFields).not.toHaveProperty('principalId');
    expect(selectedFields).not.toHaveProperty('route');
    expect(report.records[0]).toMatchObject({ actorId: 'emp-1', scope: 'payments.collect', key: 'k1' });
  });

  it('RC03, RC04, RC05, RC08: verifies payment + drawer linkage, detects inconsistency, never infers rollback on missing record', async () => {
    const baseOp = { _id: 'op-pay', scope: 'payments.collect', status: 'UNKNOWN_OUTCOME', fencingToken: 2 };

    // Missing payment -> INSUFFICIENT_EVIDENCE (NOT CONFIRMED_ROLLED_BACK!)
    const missingRes = await inspectOperationOutcome(baseOp, {
      models: {
        OrderPayment: { findOne: () => ({ lean: async () => null }) },
        CashDrawerTransaction: { findById: () => ({ lean: async () => null }) }
      }
    });
    expect(missingRes.classification).toBe(RECOVERY_CLASS.INSUFFICIENT_EVIDENCE);

    // Payment exists without expected drawer movement -> INCONSISTENT_RECORDS
    const inconsistentRes = await inspectOperationOutcome(baseOp, {
      models: {
        OrderPayment: {
          findOne: () => ({
            lean: async () => ({ _id: 'p1', orderId: 'o1', method: 'CASH', collectionMode: 'DIRECT', status: 'SETTLED', cashDrawerTransactionId: 'd1' })
          })
        },
        CashDrawerTransaction: { findById: () => ({ lean: async () => null }) }
      }
    });
    expect(inconsistentRes.classification).toBe(RECOVERY_CLASS.INCONSISTENT_RECORDS);

    // Payment + Drawer verified -> CONFIRMED_COMPLETED with reconstructed response
    const confirmedRes = await inspectOperationOutcome(baseOp, {
      models: {
        OrderPayment: {
          findOne: () => ({
            lean: async () => ({ _id: 'p1', paymentNo: 'PAY-1', orderId: 'o1', method: 'CASH', collectionMode: 'DIRECT', status: 'SETTLED', cashDrawerTransactionId: 'd1' })
          })
        },
        CashDrawerTransaction: { findById: () => ({ lean: async () => ({ _id: 'd1' }) }) }
      }
    });
    expect(confirmedRes.classification).toBe(RECOVERY_CLASS.CONFIRMED_COMPLETED);
    expect(confirmedRes.reconstructedResponse.reconstructed).toBe(true);

    // Unregistered legacy scope -> MANUAL_REVIEW_REQUIRED
    const legacyRes = await inspectOperationOutcome({ _id: 'op-legacy', scope: 'legacy.unknown', status: 'UNKNOWN_OUTCOME' });
    expect(legacyRes.classification).toBe(RECOVERY_CLASS.MANUAL_REVIEW_REQUIRED);
  });

  it('RC06: authenticated /operations/status derives actorId from auth token and never exposes another user', async () => {
    const findOne = vi.fn(async (filter) =>
      filter.actorId === 'emp-A' && filter.key === 'k-A'
        ? { _id: 'op-A', actorId: 'emp-A', scope: 'orders.create', key: 'k-A', status: 'COMPLETED', responseStatus: 201, responsePayload: { ok: true } }
        : null
    );
    const app = express();
    app.use(
      createOperationRecoveryRouter({
        authMiddleware: (req, _res, next) => {
          req.auth = { actorId: 'emp-B', actorType: 'EMPLOYEE' };
          next();
        },
        serviceContext: { operationModel: { findOne } }
      })
    );
    app.use(errorHandler);

    await request(app)
      .get('/operations/status?scope=orders.create&key=k-A')
      .expect(404);
    expect(findOne).toHaveBeenCalledWith({ actorId: 'emp-B', scope: 'orders.create', key: 'k-A' }, null, expect.anything());
  });

  it('RC07: repairOperationFromEvidence requires ADMIN_RECONCILIATION authority', async () => {
    await expect(
      repairOperationFromEvidence({ _id: 'op-1', scope: 'orders.create', status: 'UNKNOWN_OUTCOME' }, {})
    ).rejects.toMatchObject({ code: 'RECONCILIATION_AUTHORITY_REQUIRED' });
  });
});

describe('Phase 01.1 — RY01–RY12: Fail-Closed Duplicate Retry & Unified Execution Budget', () => {
  it('RY01–RY03: duplicate-key retry fails closed when allowlist is empty and matches exact index only', () => {
    const dupErr = Object.assign(new Error('E11000 duplicate key error collection: db.orders index: orderNumber_1 dup key'), {
      code: 11000
    });
    expect(extractDuplicateIndexName(dupErr)).toBe('orderNumber_1');
    expect(isDuplicateIndexRetryable(dupErr, undefined)).toBe(false);
    expect(isDuplicateIndexRetryable(dupErr, [])).toBe(false);
    expect(isDuplicateIndexRetryable(dupErr, ['orderNumber'])).toBe(false); // substring rejected!
    expect(isDuplicateIndexRetryable(dupErr, ['orderNumber_1'])).toBe(true);
    expect(isDuplicateIndexRetryable(dupErr, ['other_1'])).toBe(false);
  });

  it('RY06 & RY08: enforces unified callback invocation budget and pre-commit deadline check', async () => {
    let invocations = 0;
    const aggressiveDriverSession = activeMockSession({
      withTransaction: async (fn) => {
        // Simulate driver internally retrying callback 5 times when budget is 2
        for (let i = 0; i < 5; i += 1) {
          await fn();
        }
      }
    });

    await expect(
      runInTransaction(
        async () => {
          invocations += 1;
        },
        {},
        { startSession: async () => aggressiveDriverSession, maxAttempts: 2 }
      )
    ).rejects.toMatchObject({ code: 'TRANSACTION_RETRY_BUDGET_EXCEEDED', status: 503 });
    expect(invocations).toBe(2);

    // Pre-commit deadline check aborts before commit if work ran past deadline
    await expect(
      runInTransaction(
        async () => {
          await new Promise((r) => setTimeout(r, 40));
          return 'late';
        },
        {},
        { startSession: async () => activeMockSession(), deadlineAt: Date.now() + 15 }
      )
    ).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT', status: 503 });
  });
});

describe('Phase 01.1 — JL01–JL12: Distributed Job Lease Renewal & Monotonic Fencing', () => {
  it('JL01, JL05, JL07, JL12: preserves monotonic fencingToken via updateOne (not delete) and blocks stale release', async () => {
    const updateOne = vi.fn(async () => ({ matchedCount: 1, modifiedCount: 1 }));
    const findOneAndUpdate = vi.fn(async () => ({
      name: 'shift-warnings',
      ownerId: 'w1',
      acquisitionId: 'acq-1',
      fencingToken: 5,
      leaseUntil: new Date(Date.now() + 5000)
    }));
    const model = { findOneAndUpdate, updateOne };

    const acquired = await acquireJobLease('shift-warnings', { ownerId: 'w1', acquisitionId: 'acq-1', JobLeaseModel: model });
    expect(acquired.fencingToken).toBe(5);
    // Filter MUST NOT include ownerId so same process cannot bypass an active lease
    expect(findOneAndUpdate.mock.calls[0][0].$or).toEqual([{ leaseUntil: null }, { leaseUntil: { $lte: expect.any(Date) } }]);

    await releaseJobLease('shift-warnings', { ownerId: 'w1', acquisitionId: 'acq-1', fencingToken: 5, JobLeaseModel: model });
    expect(updateOne).toHaveBeenCalledWith(
      { name: 'shift-warnings', ownerId: 'w1', acquisitionId: 'acq-1', fencingToken: 5 },
      expect.objectContaining({ $set: expect.objectContaining({ ownerId: null, acquisitionId: null, leaseUntil: null }) })
    );

    // Missing acquisitionId/fencingToken cannot renew or release
    expect(await renewJobLease('shift-warnings', { ownerId: 'w1', JobLeaseModel: model })).toBeNull();
  });

  it('JL02, JL04, JL08: renews lease during long job, signals lost ownership, and cleans up timers', async () => {
    let renewCalls = 0;
    const model = {
      findOneAndUpdate: vi.fn(async (filter) => {
        if (filter.acquisitionId) {
          renewCalls += 1;
          // Succeed once, then simulate lost lease on 2nd renewal
          return renewCalls === 1 ? { ...filter, leaseUntil: new Date(Date.now() + 500) } : null;
        }
        return {
          name: 'long-job',
          ownerId: 'w1',
          acquisitionId: 'acq-1',
          fencingToken: 1,
          leaseUntil: new Date(Date.now() + 200)
        };
      }),
      updateOne: vi.fn(async () => ({ matchedCount: 1 }))
    };

    let sawLost = false;
    const res = await withJobLease(
      'long-job',
      async (handle) => {
        await new Promise((r) => setTimeout(r, 95));
        sawLost = !handle.isValid();
        return 'done';
      },
      { leaseMs: 120, renewIntervalMs: 30, JobLeaseModel: model }
    );
    expect(renewCalls).toBeGreaterThanOrEqual(2);
    expect(sawLost).toBe(true);
    expect(res.lost).toBe(true);
    // Because lease was lost, releaseJobLease MUST NOT be called (avoiding touching newer owner)
    expect(model.updateOne).not.toHaveBeenCalled();
  });
});

describe('Phase 01.1 — RD01–RD10 & SD01–SD10: Migration-Aware Readiness & Unified Shutdown', () => {
  it('RD01–RD04 & RD10: detects missing/incompatible critical indexes and prevents startup from overriding DRAINING', async () => {
    const badOps = verifyCollectionIndexes(
      'operationrequests',
      [{ name: 'createdAt_1', key: { createdAt: 1 }, expireAfterSeconds: 172800 }],
      [{ collection: 'operationrequests', label: 'operation_identity_unique', key: { actorId: 1, scope: 1, key: 1 }, unique: true }]
    );
    expect(badOps.ok).toBe(false);
    expect(badOps.missing).toHaveLength(1);
    expect(badOps.incompatible[0].label).toBe('legacy_unconditional_createdAt_ttl_present');

    const badLease = verifyCollectionIndexes(
      'jobleases',
      [{ name: 'idx_job_lease_ttl', key: { leaseUntil: 1 }, expireAfterSeconds: 3600 }],
      [{ collection: 'jobleases', label: 'job_lease_name_unique', key: { name: 1 }, unique: true }]
    );
    expect(badLease.ok).toBe(false);
    expect(badLease.incompatible[0].label).toBe('unsafe_job_lease_ttl_present');

    const readiness = await verifyDatabaseReadiness({
      migrationContext: {
        migrationModels: { Migration: { find: () => ({ lean: async () => [] }) } }
      },
      db: { collection: () => ({ indexes: async () => [] }) }
    });
    expect(readiness.ok).toBe(false);
    expect(readiness.migrations.pending.length).toBeGreaterThan(0);

    // RD10: startup cannot override DRAINING
    const lc = createRuntimeLifecycle(LIFECYCLE_STATES.STARTING);
    lc.setState(LIFECYCLE_STATES.DRAINING);
    expect(lc.transitionToReady()).toBe(false);
    expect(lc.getState()).toBe(LIFECYCLE_STATES.DRAINING);
  });

  it('SD05, SD07, SD08, SD10: reuses single shutdown promise, cleans drain waiters, distinguishes clean vs forced', async () => {
    const lifecycle = createRuntimeLifecycle(LIFECYCLE_STATES.READY);
    const stopWorkers = vi.fn(async () => ({ drained: true, remaining: 0 }));
    const runtime = {
      lifecycle,
      config: { http: { shutdownGraceMs: 500 } },
      workers: { stop: stopWorkers },
      detachSocket: vi.fn(async () => {}),
      server: { listening: true, close: (cb) => cb() }
    };

    const [r1, r2] = await Promise.all([shutdown(runtime, 'SIGTERM'), shutdown(runtime, 'SIGINT')]);
    expect(r1).toBe(r2);
    expect(r1).toMatchObject({ stopped: true, clean: true, forced: false, remainingTransactions: 0 });
    expect(stopWorkers).toHaveBeenCalledTimes(1);

    // Forced shutdown when worker fails to drain
    const forcedRuntime = {
      lifecycle: createRuntimeLifecycle(LIFECYCLE_STATES.READY),
      config: { http: { shutdownGraceMs: 100 } },
      workers: { stop: async () => ({ drained: false, remaining: 2 }) },
      detachSocket: async () => {},
      server: { listening: false }
    };
    const forcedRes = await shutdown(forcedRuntime, 'SIGTERM');
    expect(forcedRes).toMatchObject({ stopped: true, clean: false, forced: true, remainingWorkers: 2 });

    // SD08: Drain waiters never leak
    await waitForActiveTransactions(10);
    expect(getPendingDrainWaiterCount()).toBe(0);
  });
});
