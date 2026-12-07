import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { getRequestContext, runWithRequestContext } from '../context/request-context.js';

const correlationStorage = new AsyncLocalStorage();
const safeCorrelationId = /^[a-zA-Z0-9._:-]{8,128}$/;

export function getCorrelationId() {
  const local = correlationStorage.getStore();
  if (local?.correlationId) return local.correlationId;
  const reqContext = getRequestContext();
  return reqContext?.correlationId || null;
}

export function runWithCorrelationId(correlationId, callback) {
  const safeId = correlationId || randomUUID();
  return correlationStorage.run({ correlationId: safeId }, () => {
    return runWithRequestContext({ correlationId: safeId }, callback);
  });
}

export function correlationMiddleware(req, res, next) {
  const supplied = req.get('x-correlation-id') || req.get('x-request-id');
  const correlationId = supplied && safeCorrelationId.test(supplied) ? supplied : randomUUID();

  req.correlationId = correlationId;
  res.locals.correlationId = correlationId;
  res.setHeader('X-Correlation-ID', correlationId);

  runWithCorrelationId(correlationId, next);
}
