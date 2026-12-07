import { randomUUID } from 'node:crypto';
import { runWithRequestContext } from '../context/request-context.js';

const safeRequestId = /^[a-zA-Z0-9._:-]{8,128}$/;

export function requestIdMiddleware(req, res, next) {
  const suppliedReq = req.get('x-request-id');
  const requestId = suppliedReq && safeRequestId.test(suppliedReq) ? suppliedReq : randomUUID();

  const suppliedCorr = req.get('x-correlation-id');
  const correlationId = suppliedCorr && safeRequestId.test(suppliedCorr) ? suppliedCorr : requestId;

  req.requestId = requestId;
  req.correlationId = correlationId;
  res.locals.requestId = requestId;
  res.locals.correlationId = correlationId;
  res.setHeader('x-request-id', requestId);
  res.setHeader('X-Correlation-ID', correlationId);
  runWithRequestContext({ requestId, correlationId }, next);
}

export function createCorrelationId() {
  return randomUUID();
}
