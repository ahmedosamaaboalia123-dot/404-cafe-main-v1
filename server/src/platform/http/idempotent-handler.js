import { createHash } from 'node:crypto';
import { ApiError } from './api-error.js';
import { readIdempotencyKey } from './idempotency.middleware.js';
import {
  beginOperation,
  completeOperation,
  failOperation,
  hashCanonicalRequest
} from '../idempotency/idempotency.service.js';

const actorFor = (req) => {
  if (req.auth?.actorId) return String(req.auth.actorId);
  if (req.publicOrder?.order?._id) return String(req.publicOrder.order._id);
  if (req.guestSession?._id) return String(req.guestSession._id);
  if (req.tableGuest?.session?._id) return String(req.tableGuest.session._id);
  if (req.tableGuestSession?._id) return String(req.tableGuestSession._id);
  if (req.tableSession?._id) return String(req.tableSession._id);
  if (req.validated?.body?.customer?.phone) return String(req.validated.body.customer.phone);

  const guestHeader =
    req.headers?.['x-guest-session-id'] ??
    req.headers?.['x-guest-session-token'] ??
    req.headers?.['x-session-id'] ??
    req.headers?.['x-device-fingerprint'];
  if (guestHeader) return String(guestHeader);

  const userAgent = req.headers?.['user-agent'];
  const ip = req.ip ?? req.socket?.remoteAddress ?? 'anonymous';
  return userAgent ? `${ip}:${userAgent}` : String(ip);
};

const publicActorHash = (value) => createHash('sha256').update(String(value)).digest('hex');

function captureResponse(res) {
  return {
    locals: res.locals,
    statusCode: 200,
    payload: undefined,
    headers: new Map(),
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
    set(name, value) {
      this.headers.set(name, value);
      return this;
    },
    setHeader(name, value) {
      this.headers.set(name, value);
    },
    get headersSent() {
      return false;
    },
    get writableEnded() {
      return false;
    }
  };
}

export function idempotentAsyncHandler(scope, handler, options = {}) {
  return async function handledRequest(req, res, next) {
    let operation;
    let ownsOperation = false;
    try {
      const key = readIdempotencyKey(req);
      const actorId = options.publicActor
        ? `public:${publicActorHash(actorFor(req))}`
        : actorFor(req);
      const started = await beginOperation(
        {
          actorId,
          scope,
          key,
          requestHash: hashCanonicalRequest({
            params: req.params,
            query: req.query,
            body: req.body
          }),
          leaseMs: options.leaseMs ?? 30_000
        },
        { operationModel: options.operationModel }
      );
      operation = started.operation;
      ownsOperation = started.state === 'NEW';
      if (started.state === 'COMPLETED')
        return res.status(operation.responseStatus).json(operation.responsePayload);
      if (started.state !== 'NEW')
        throw new ApiError({
          code:
            started.state === 'PROCESSING'
              ? 'OPERATION_IN_PROGRESS'
              : 'OPERATION_PREVIOUSLY_FAILED',
          status: 409,
          messageAr:
            started.state === 'PROCESSING'
              ? 'العملية قيد التنفيذ بالفعل'
              : 'تعذّر تنفيذ المحاولة السابقة. أعد المحاولة.',
          retryable: started.state === 'PROCESSING' || started.state === 'FAILED'
        });
      req.operationRequestId = operation._id;
      const captured = captureResponse(res);
      await handler(req, captured);
      if (captured.payload === undefined)
        throw new Error(`IDEMPOTENT_HANDLER_WITHOUT_RESPONSE:${scope}`);
      await completeOperation(
        operation._id,
        { status: captured.statusCode, payload: captured.payload },
        { operationModel: options.operationModel }
      );
      for (const [name, value] of captured.headers) res.set(name, value);
      return res.status(captured.statusCode).json(captured.payload);
    } catch (error) {
      if (ownsOperation && operation?._id && operation.status === 'PROCESSING')
        await failOperation(
          operation._id,
          { code: error.code ?? 'INTERNAL_ERROR', status: error.status ?? 500 },
          { operationModel: options.operationModel }
        ).catch(() => {});
      next(error);
    }
  };
}
