import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { ApiError } from './api-error.js';
import { readIdempotencyKey } from './idempotency.middleware.js';
import { getRequestContext, runWithRequestContext } from '../context/request-context.js';
import { isUnknownCommitResult, runInTransaction } from '../database/transaction.js';
import {
  beginOperation,
  completeOperation,
  createLeaseOwner,
  failOperation,
  hashCanonicalRequest,
  markOperationUnknownOutcome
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

function isUnknownOutcomeError(error) {
  return Boolean(
    error?.code === 'UNKNOWN_OPERATION_OUTCOME' ||
      error?.details?.unknownOutcome === true ||
      isUnknownCommitResult(error)
  );
}

export function idempotentAsyncHandler(scope, handler, options = {}) {
  return async function handledRequest(req, res, next) {
    let operation;
    let ownsOperation = false;
    let leaseOwner = null;
    let fencingToken = null;
    let completed = false;
    try {
      const key = readIdempotencyKey(req);
      const actorId = options.publicActor
        ? `public:${publicActorHash(actorFor(req))}`
        : actorFor(req);
      leaseOwner = createLeaseOwner(scope);
      const started = await beginOperation(
        {
          actorId,
          scope,
          key,
          leaseOwner,
          requestHash: hashCanonicalRequest({
            params: req.params,
            query: req.query,
            body: req.body
          }),
          leaseMs: options.leaseMs ?? 30_000,
          allowRetryOnFailed: options.allowRetryOnFailed ?? false
        },
        { operationModel: options.operationModel }
      );
      operation = started.operation;
      ownsOperation = started.state === 'NEW';
      fencingToken = operation?.fencingToken ?? 1;

      if (started.state === 'COMPLETED') {
        if (res.headersSent || res.writableEnded) return undefined;
        return res.status(operation.responseStatus).json(operation.responsePayload);
      }
      if (started.state === 'UNKNOWN_OUTCOME') {
        throw new ApiError({
          code: 'UNKNOWN_OPERATION_OUTCOME',
          status: 503,
          messageAr:
            'نتيجة المحاولة السابقة غير مؤكدة بعد. راجع حالة العملية قبل إعادة الإرسال لتجنب التكرار.',
          retryable: false,
          details: { unknownOutcome: true, scope, key }
        });
      }
      if (started.state !== 'NEW') {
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
          retryable: started.state === 'PROCESSING'
        });
      }

      req.operationRequestId = operation._id;
      req.operationOwnership = Object.freeze({
        operationId: operation._id,
        leaseOwner,
        fencingToken
      });
      req.isIdempotentMutation = true;

      const ownershipContext = {
        operationModel: options.operationModel,
        leaseOwner,
        fencingToken
      };

      const shouldWrapInTransaction =
        options.transactional !== false &&
        (Boolean(options.startSession) ||
          (!options.operationModel && mongoose.connection.readyState === 1));

      let captured;
      if (shouldWrapInTransaction) {
        captured = await runInTransaction(
          async (tx) => {
            const innerCaptured = captureResponse(res);
            await runWithRequestContext(
              {
                ...getRequestContext(),
                session: tx.session,
                operationRequestId: operation._id,
                operationOwnership: req.operationOwnership,
                isProtectedMutation: true
              },
              async () => {
                await handler(req, innerCaptured);
              }
            );
            if (innerCaptured.payload === undefined) {
              throw new Error(`IDEMPOTENT_HANDLER_WITHOUT_RESPONSE:${scope}`);
            }
            await completeOperation(
              operation._id,
              { status: innerCaptured.statusCode, payload: innerCaptured.payload },
              { ...ownershipContext, session: tx.session }
            );
            return innerCaptured;
          },
          { startSession: options.startSession },
          options.transactionOptions ?? {}
        );
      } else {
        captured = captureResponse(res);
        await runWithRequestContext(
          {
            ...getRequestContext(),
            operationRequestId: operation._id,
            operationOwnership: req.operationOwnership,
            isProtectedMutation: true
          },
          async () => {
            await handler(req, captured);
          }
        );
        if (captured.payload === undefined) {
          throw new Error(`IDEMPOTENT_HANDLER_WITHOUT_RESPONSE:${scope}`);
        }
        await completeOperation(
          operation._id,
          { status: captured.statusCode, payload: captured.payload },
          ownershipContext
        );
      }

      completed = true;
      if (res.headersSent || res.writableEnded) {
        // Durable outcome is already committed and replayable; never attempt a second HTTP response.
        return undefined;
      }
      for (const [name, value] of captured.headers) res.set(name, value);
      return res.status(captured.statusCode).json(captured.payload);
    } catch (error) {
      if (ownsOperation && !completed && operation?._id) {
        const ownershipContext = {
          operationModel: options.operationModel,
          leaseOwner,
          fencingToken
        };
        if (isUnknownOutcomeError(error)) {
          await markOperationUnknownOutcome(
            operation._id,
            {
              code: error.code ?? 'UNKNOWN_OPERATION_OUTCOME',
              status: error.status ?? 503,
              message: error.message
            },
            ownershipContext
          ).catch((recordErr) => {
            console.error('[IDEMPOTENCY] Failed to mark UNKNOWN_OUTCOME:', recordErr?.message);
          });
        } else if (error?.code !== 'OPERATION_OWNERSHIP_LOST') {
          await failOperation(
            operation._id,
            {
              code: error.code ?? 'INTERNAL_ERROR',
              status: error.status ?? 500,
              retryable: Boolean(error.retryable)
            },
            ownershipContext
          ).catch((recordErr) => {
            console.error('[IDEMPOTENCY] Failed to mark FAILED:', recordErr?.message);
          });
        }
      }
      if (res.headersSent || res.writableEnded) return undefined;
      return next(error);
    }
  };
}
