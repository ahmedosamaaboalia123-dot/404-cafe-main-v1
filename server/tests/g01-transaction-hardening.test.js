import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { runWithRequestContext, getRequestContext } from '../src/platform/context/request-context.js';
import { runInTransaction } from '../src/platform/database/transaction.js';
import { canUseStandaloneFallback, resolveTransactionScope, isStandaloneTopologyTransactionError } from '../src/platform/database/transaction-policy.js';
import { asyncHandler } from '../src/platform/http/async-handler.js';
import { errorHandler } from '../src/platform/http/error-handler.js';
import { responseTimeout } from '../src/platform/http/response-timeout.js';

describe('G01 transaction and HTTP regression', () => {
  it('rejects replacing an active inherited session with a different or null session', async () => {
    const parent = { inTransaction: () => true };
    const work = vi.fn();
    await runWithRequestContext({ session: parent, isProtectedMutation: true }, async () => {
      for (const session of [null, { inTransaction: () => true }]) {
        await expect(runInTransaction(work, { session })).rejects.toMatchObject({ code: 'TRANSACTION_SESSION_CONFLICT' });
      }
    });
    expect(work).not.toHaveBeenCalled();
  });

  it('propagates an explicit active session into nested services without taking ownership', async () => {
    const session = { inTransaction: () => true, endSession: vi.fn() };
    await runInTransaction(async () => {
      expect(getRequestContext().session).toBe(session);
      await runInTransaction(async (tx) => expect(tx.session).toBe(session));
    }, { session }, { protectedMutation: true });
    expect(session.endSession).not.toHaveBeenCalled();
  });

  it('does not re-execute a callback on unsupported topology errors after work began', async () => {
    const work = vi.fn(async () => { throw new Error('Transaction numbers are only allowed on a replica set member or mongos'); });
    const session = { withTransaction: async (callback) => callback(), endSession: vi.fn() };
    await expect(runInTransaction(work, { startSession: async () => session }, { allowStandaloneFallback: true })).rejects.toMatchObject({ code: 'TRANSACTIONS_UNAVAILABLE' });
    expect(work).toHaveBeenCalledTimes(1);
    expect(session.endSession).toHaveBeenCalledOnce();
  });

  it('does not allow nested flags or a second signal to weaken the parent', () => {
    const parent = new AbortController();
    const child = new AbortController();
    const scope = resolveTransactionScope({ signal: parent.signal, isProtectedMutation: true, deadlineAt: 100 }, { signal: child.signal, protectedMutation: false, deadlineAt: 200 });
    expect(scope.deadlineAt).toBe(100);
    expect(canUseStandaloneFallback({}, { allowStandaloneFallback: true }, scope, 0, 'test')).toBe(false);
    parent.abort();
    expect(scope.signal.aborted).toBe(true);
  });

  it('recognizes the short server topology error without treating unrelated IllegalOperation as topology failure', () => {
    expect(isStandaloneTopologyTransactionError({ code: 20, message: 'Transaction numbers are only allowed on a replica set' })).toBe(true);
    expect(isStandaloneTopologyTransactionError({ code: 20, message: 'An unrelated operation is not allowed' })).toBe(false);
  });

  it('delegates errors after partial headers but not after a completed response', () => {
    const error = new Error('stream failed');
    const next = vi.fn();
    errorHandler(error, {}, { headersSent: true, writableEnded: false }, next);
    expect(next).toHaveBeenCalledWith(error);
    next.mockClear();
    errorHandler(error, {}, { headersSent: true, writableEnded: true }, next);
    expect(next).not.toHaveBeenCalled();
  });

  it('does not start an async mutation after earlier middleware exceeds the deadline', async () => {
    const app = express();
    const work = vi.fn((_req, res) => res.json({ ok: true }));
    let lateNext;
    const middlewareFinished = new Promise((resolve) => { lateNext = resolve; });
    app.use(responseTimeout(15));
    app.post('/slow-auth', (_req, _res, next) => {
      setTimeout(() => { next(); lateNext(); }, 60);
    }, asyncHandler(work));
    app.use(errorHandler);
    const response = await request(app).post('/slow-auth').expect(503);
    expect(response.body.error.code).toBe('UNKNOWN_OPERATION_OUTCOME');
    await middlewareFinished;
    expect(work).not.toHaveBeenCalled();
  });
});
