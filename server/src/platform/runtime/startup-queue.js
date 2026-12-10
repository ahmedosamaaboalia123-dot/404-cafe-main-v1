import { randomUUID } from 'node:crypto';

const READ_METHODS = new Set(['GET', 'HEAD']);
const SAFE_ID = /^[a-zA-Z0-9._:-]{8,128}$/;

export function sendStartupResponse(req, res, state = 'STARTING') {
  if (res.writableEnded || res.headersSent || res.destroyed) return;
  const supplied = req.headers?.['x-request-id'];
  const requestId = typeof supplied === 'string' && SAFE_ID.test(supplied) ? supplied : randomUUID();
  const suppliedCorr = req.headers?.['x-correlation-id'];
  const correlationId = typeof suppliedCorr === 'string' && SAFE_ID.test(suppliedCorr) ? suppliedCorr : requestId;
  const meta = { requestId, serverTime: new Date().toISOString() };
  const isLive = req.method === 'GET' && req.url?.split('?')[0] === '/health/live';
  const draining = state === 'DRAINING' || state === 'STOPPED';
  res.statusCode = isLive && !draining ? 200 : 503;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Request-ID', requestId);
  res.setHeader('X-Correlation-ID', correlationId);
  if (res.statusCode === 503) res.setHeader('Retry-After', '2');
  const payload = res.statusCode === 200 ? { ok: true, data: { status: 'UP' }, meta } : {
    ok: false,
    error: { code: draining ? 'SERVICE_DRAINING' : 'SERVICE_NOT_READY',
      messageAr: draining ? 'الخادم قيد الإغلاق الآمن' : 'الخدمة غير جاهزة',
      fieldErrors: [], retryable: true, details: { lifecycleState: state } },
    meta
  };
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify(payload));
}

export function createStartupQueue({ maxSize = 100, timeoutMs = 15000, respond = sendStartupResponse } = {}) {
  if (!Number.isSafeInteger(maxSize) || maxSize < 1 || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new Error('Invalid startup queue configuration');
  const pending = new Map();
  let state = 'STARTING';
  function handler(req, res) {
    const method = String(req.method ?? 'GET').toUpperCase();
    const health = req.url?.split('?')[0]?.startsWith('/health/');
    if (state !== 'STARTING' || health || !READ_METHODS.has(method) || pending.size >= maxSize || req.headers?.['transfer-encoding'] || Number(req.headers?.['content-length'] ?? 0) > 0) {
      respond(req, res, state);
      return;
    }
    if (res.destroyed || res.writableEnded || req.aborted) return;
    const cleanup = () => {
      const entry = pending.get(res);
      if (!entry) return false;
      pending.delete(res);
      clearTimeout(entry.timer);
      req.removeListener('aborted', cleanup);
      res.removeListener('close', cleanup);
      res.removeListener('finish', cleanup);
      return true;
    };
    const timer = setTimeout(() => { if (cleanup()) respond(req, res, state); }, timeoutMs);
    timer.unref?.();
    pending.set(res, { req, res, timer, cleanup });
    req.once('aborted', cleanup);
    res.once('close', cleanup);
    res.once('finish', cleanup);
  }
  return {
    handler,
    get size() { return pending.size; },
    flush(nextState, replay) {
      state = nextState;
      for (const entry of [...pending.values()]) {
        if (!entry.cleanup() || entry.res.destroyed || entry.res.writableEnded || entry.req.aborted) continue;
        if (state === 'READY' && typeof replay === 'function') replay(entry.req, entry.res);
        else respond(entry.req, entry.res, state);
      }
    }
  };
}
