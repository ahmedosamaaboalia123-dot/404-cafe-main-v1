import { EventEmitter } from 'node:events';
import http from 'node:http';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createStartupQueue, sendStartupResponse } from '../src/platform/runtime/startup-queue.js';
import { createRuntimeLifecycle, createLifecycleGate, LIFECYCLE_STATES } from '../src/platform/runtime/lifecycle.js';
import { errorHandler } from '../src/platform/http/error-handler.js';
import { startWorkers } from '../src/jobs/worker-runner.js';
import { bootstrap, shutdown } from '../src/bootstrap.js';
import { closeBody } from '../src/modules/drawer/drawer.validation.js';
import { closeShift } from '../src/modules/drawer/drawer.service.js';
import { emitDueShiftWarnings } from '../src/modules/drawer/open-shift-warning.service.js';
import { tickOutbox } from '../src/jobs/outbox.job.js';
import { toDecimal128 } from '../src/platform/database/decimal.js';

const env = { NODE_ENV: 'test', PORT: '5099', MONGODB_URI: 'mongodb://127.0.0.1:27017/test?replicaSet=rs0' };
const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};
const fakeRequest = (method = 'GET') => Object.assign(new EventEmitter(), { method, url: '/api/v1/orders', headers: {} });
const fakeResponse = () => Object.assign(new EventEmitter(), {
  setHeader: vi.fn(), end: vi.fn(), destroyed: false, writableEnded: false, headersSent: false
});

describe('G05 startup admission and lifecycle', () => {
  it('removes aborted and expired entries immediately and replays only remaining reads', async () => {
    vi.useFakeTimers();
    try {
      const respond = vi.fn();
      const queue = createStartupQueue({ maxSize: 2, timeoutMs: 100, respond });
      const a = fakeRequest(), ar = fakeResponse(), b = fakeRequest(), br = fakeResponse();
      queue.handler(a, ar); queue.handler(b, br);
      expect(queue.size).toBe(2);
      queue.handler(fakeRequest(), fakeResponse());
      expect(respond).toHaveBeenCalledTimes(1);
      a.emit('aborted');
      expect(queue.size).toBe(1);
      await vi.advanceTimersByTimeAsync(100);
      expect(queue.size).toBe(0);
      expect(respond).toHaveBeenCalledTimes(2);
      expect(br.listenerCount('close')).toBe(0);
      const c = fakeRequest(), cr = fakeResponse(), replay = vi.fn();
      queue.handler(c, cr);
      queue.handler(fakeRequest('POST'), fakeResponse());
      queue.flush('READY', replay);
      expect(replay).toHaveBeenCalledExactlyOnceWith(c, cr);
      expect(queue.size).toBe(0);
    } finally { vi.useRealTimers(); }
  });
  it('returns standard request IDs, error fields, metadata and retry headers before Express', () => {
    const req = fakeRequest('POST'), res = fakeResponse();
    req.headers['x-request-id'] = 'g05-test-id';
    sendStartupResponse(req, res);
    expect(res.statusCode).toBe(503);
    expect(res.setHeader).toHaveBeenCalledWith('X-Request-ID', 'g05-test-id');
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '2');
    expect(JSON.parse(res.end.mock.calls[0][0])).toMatchObject({
      ok: false, error: { code: 'SERVICE_NOT_READY', retryable: true, fieldErrors: [] },
      meta: { requestId: 'g05-test-id', serverTime: expect.any(String) }
    });
  });
  it('rejects new business reads and writes while starting or draining', async () => {
    const lifecycle = createRuntimeLifecycle();
    const app = express();
    app.use(createLifecycleGate(lifecycle));
    app.all('/orders', (_req, res) => res.sendStatus(200));
    app.use(errorHandler);
    await request(app).get('/orders').expect(503);
    lifecycle.transitionToReady();
    await request(app).get('/orders').expect(200);
    lifecycle.setState(LIFECYCLE_STATES.DRAINING);
    await request(app).get('/orders').expect(503);
    await request(app).post('/orders').expect(503);
    lifecycle.setState(LIFECYCLE_STATES.FAILED);
    expect(lifecycle.getState()).toBe(LIFECYCLE_STATES.DRAINING);
  });
  it('waits for database and role initialization before mounting business traffic', async () => {
    const database = deferred(), roles = deferred();
    const ensureSystemRoles = vi.fn(() => roles.promise);
    const attachSocketTransport = vi.fn(() => ({ io: {}, detach: async () => {} }));
    const server = http.createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let completed = false;
    const pending = bootstrap({ env, server, startupDependencies: { connectMongo: () => database.promise, ensureSystemRoles, attachSocketTransport } }).then(value => { completed = true; return value; });
    try {
      await Promise.resolve();
      expect(completed).toBe(false);
      database.resolve();
      await Promise.resolve();
      expect(ensureSystemRoles).toHaveBeenCalledTimes(1);
      expect(completed).toBe(false);
      expect(attachSocketTransport).not.toHaveBeenCalled();
      roles.resolve();
      const runtime = await pending;
      expect(runtime.lifecycle.isReady()).toBe(true);
      expect(attachSocketTransport).toHaveBeenCalledTimes(1);
      await shutdown(runtime, 'TEST');
    } finally { database.resolve(); roles.resolve(); if (server.listening) await new Promise(resolve => server.close(resolve)); }
  });
});

describe('G05 worker supervision', () => {
  it('validates unique job names and explicit first-run timing, then drains active work', async () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn();
      expect(() => startWorkers([{ name: 'x', intervalMs: 1, run }, { name: 'x', intervalMs: 1, run }])).toThrow('duplicate worker');
      const work = deferred();
      const immediate = vi.fn(() => work.promise);
      const delayed = vi.fn();
      const workers = startWorkers([
        { name: 'immediate', intervalMs: 50, firstRun: 'immediate', run: immediate },
        { name: 'delayed', intervalMs: 50, firstRun: 'after-interval', run: delayed }
      ]);
      await vi.advanceTimersByTimeAsync(0);
      expect(immediate).toHaveBeenCalledTimes(1);
      expect(delayed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(100);
      expect(immediate).toHaveBeenCalledTimes(1);
      expect(delayed).toHaveBeenCalledTimes(2);
      const stop = workers.stop({ timeoutMs: 100 });
      expect(immediate.mock.calls[0][0].signal.aborted).toBe(true);
      work.resolve();
      expect(await stop).toMatchObject({ drained: true, remaining: 0 });
      await vi.advanceTimersByTimeAsync(100);
      expect(immediate).toHaveBeenCalledTimes(1);
      expect(delayed).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
  it('does not start another outbox claim once shutdown has been signaled', async () => {
    const controller = new globalThis.AbortController();
    controller.abort();
    const claim = vi.fn();
    expect(await tickOutbox({ signal: controller.signal, outboxJobsPort: { claim } })).toMatchObject({ claimed: 0 });
    expect(claim).not.toHaveBeenCalled();
  });
});

describe('G05 manual drawer reconciliation', () => {
  it.each([undefined, null, '', 'not money', '-10', '1.234'])('rejects invalid or absent cash count %s', async value => {
    expect(closeBody.safeParse({ actualClosingBalance: value }).success).toBe(false);
    await expect(closeShift('shift', { actualClosingBalance: value })).rejects.toMatchObject({ code: 'ACTUAL_CASH_COUNT_REQUIRED' });
  });
  it('accepts an explicit zero but refuses automated close regardless of force flag', async () => {
    expect(closeBody.parse({ actualClosingBalance: '٠' }).actualClosingBalance).toBe('0');
    await expect(closeShift('shift', { actualClosingBalance: '0', forceClose: true }, { actorType: 'SYSTEM' })).rejects.toMatchObject({ code: 'AUTOMATIC_SHIFT_CLOSE_FORBIDDEN' });
  });
  it('only records warnings and never closes or reconciles an overdue shift', async () => {
    const shift = { _id: 'shift', shiftNo: 'SH-1', openedAt: new Date('2026-01-01T00:00:00Z'), status: 'OPEN', reconciliationStatus: 'PENDING', expectedClosingBalance: toDecimal128('200'), currency: 'EGP', save: vi.fn() };
    const warning = { _id: 'warning', save: vi.fn() };
    const enqueueDomainEvent = vi.fn(async () => ({ _id: 'event' }));
    const result = await emitDueShiftWarnings(new Date('2026-01-02T00:00:00Z'), {
      session: {}, enqueueDomainEvent,
      drawerModels: {
        CashDrawerShift: { find: () => ({ limit: async () => [shift] }), findOne: () => ({ session: async () => shift }) },
        DrawerShiftAlert: { findOne: () => ({ session: async () => null }), create: async () => [warning] }
      }
    });
    expect(result).toEqual([warning]);
    expect(shift.status).toBe('OPEN');
    expect(shift.reconciliationStatus).toBe('PENDING');
    expect(shift.actualClosingBalance).toBeUndefined();
    expect(enqueueDomainEvent).toHaveBeenCalledWith(expect.objectContaining({ aggregateType: 'DrawerShiftAlert', aggregateId: 'warning', sequence: 1 }), expect.objectContaining({ session: {} }));
  });
});

describe('G05 bounded shutdown', () => {
  it('reports a forced shutdown if database disconnect cannot complete', async () => {
    const lifecycle = createRuntimeLifecycle(LIFECYCLE_STATES.READY);
    const result = await shutdown({
      lifecycle, config: { http: { shutdownGraceMs: 100 } },
      server: { listening: false }, disconnectDatabase: () => new Promise(() => {})
    }, 'TEST');
    expect(result).toMatchObject({ clean: false, forced: true, databaseClosed: false });
    expect(lifecycle.getState()).toBe(LIFECYCLE_STATES.STOPPED);
  });
});

describe('G05 startup failures', () => {
  it('does not mount sockets or become ready if shutdown wins the startup race', async () => {
    const database = deferred();
    const lifecycle = createRuntimeLifecycle();
    const ensureSystemRoles = vi.fn();
    const attachSocketTransport = vi.fn();
    const server = http.createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const pending = bootstrap({ env, server, lifecycle, startupDependencies: { connectMongo: () => database.promise, ensureSystemRoles, attachSocketTransport } });
    try {
      lifecycle.setState(LIFECYCLE_STATES.DRAINING);
      database.resolve();
      const runtime = await pending;
      expect(await runtime.readyPromise).toBe(false);
      expect(ensureSystemRoles).not.toHaveBeenCalled();
      expect(attachSocketTransport).not.toHaveBeenCalled();
      expect(lifecycle.getState()).toBe(LIFECYCLE_STATES.DRAINING);
      await shutdown(runtime, 'TEST');
    } finally { database.resolve(); if (server.listening) await new Promise(resolve => server.close(resolve)); }
  });
  it('rejects an invalid distributed lease rather than silently running unlocked', () => {
    expect(() => startWorkers([{ name: 'unsafe', intervalMs: 100, distributedLeaseMs: 0, run: vi.fn() }])).toThrow('worker definition');
  });
});
