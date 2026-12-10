import { createHash } from 'node:crypto';
import { ApiError } from './api-error.js';
import { readIdempotencyKey } from './idempotency.middleware.js';
import { getRequestContext, runWithRequestContext } from '../context/request-context.js';
import { isUnknownCommitResult, runInTransaction } from '../database/transaction.js';
import {
  assertOperationOwnershipInTransaction,
  beginOperation,
  completeOperation,
  createLeaseOwner,
  failOperation,
  hashCanonicalRequest,
  markOperationUnknownOutcome
} from '../idempotency/idempotency.service.js';

export const EXECUTION_CLASS = Object.freeze({
  TRANSACTIONAL_MUTATION: 'TRANSACTIONAL_MUTATION',
  EXTERNAL_EFFECT_STAGED: 'EXTERNAL_EFFECT_STAGED',
  EXPLICIT_NON_TRANSACTIONAL: 'EXPLICIT_NON_TRANSACTIONAL'
});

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
  const middleware = async function handledRequest(req, res, next) {
    let operation;
    let ownsOperation = false;
    let leaseOwner = null;
    let fencingToken = null;
    let completed = false;
    let businessStarted = false;
    let callbackReturned = false;
    let transactional = false;
    try {
      if (res.writableEnded || res.destroyed || req.signal?.aborted) return undefined;
      const key = readIdempotencyKey(req);
      const actorId = options.publicActor
        ? `public:${publicActorHash(actorFor(req))}`
        : actorFor(req);
      // Only trusted identities participate. Checkout phone alone is not an
      // authenticated principal and must not let strangers block another customer.
      const trustedPrincipal = Boolean(req.auth?.actorId || req.publicOrder?.order?._id ||
        req.guestSession?._id || req.tableGuest?.session?._id || req.tableGuestSession?._id);
      const coordinationSlot = trustedPrincipal && req.get('x-operation-intent-mode') === 'shared-v1'
        ? hashCanonicalRequest(req.publicOrder?.order?._id ? { orderId: String(req.publicOrder.order._id) } : (req.validated?.params ?? req.params ?? {}))
        : null;
      leaseOwner = createLeaseOwner(scope);
      const started = await beginOperation(
        {
          actorId,
          scope,
          key,
          leaseOwner,
          coordinationSlot,
          requestHash: hashCanonicalRequest({
            params: req.params,
            query: req.query,
            body: req.body,
            ...(options.requestFingerprint ? { fingerprint: options.requestFingerprint(req) } : {})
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
        if (res.headersSent || res.writableEnded || res.destroyed) return undefined;
        if (operation.responsePayloadCompacted || operation.responsePayload === undefined || operation.responsePayload === null) {
          throw new ApiError({
            code: 'OPERATION_ALREADY_COMPLETED',
            status: 409,
            messageAr: 'تم تنفيذ هذه العملية وتثبيتها مسبقاً ولا يمكن إعادة تنفيذها',
            retryable: false,
            details: {
              scope,
              key,
              completedAt: operation.completedAt ?? null,
              resourceRefs: operation.resourceRefs ?? null,
              replayCompacted: true
            }
          });
        }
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

      if (res.writableEnded || res.destroyed || req.signal?.aborted) {
        // Reservation may have finished after the HTTP deadline; no business work has run.
        throw new ApiError({
          code: 'REQUEST_ABORTED',
          status: 503,
          messageAr: 'تم إلغاء الطلب قبل بدء تنفيذ العملية',
          retryable: true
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
        fencingToken,
        permanentDeduplication: options.permanentDeduplication !== false
      };

      // P01-F02: Explicit execution classification — NEVER infer non-transactional mode
      // from mongoose.connection.readyState or injected operationModel.
      const executionClass =
        options.executionClass ??
        (options.transactional === false
          ? EXECUTION_CLASS.EXPLICIT_NON_TRANSACTIONAL
          : EXECUTION_CLASS.TRANSACTIONAL_MUTATION);

      if (!Object.values(EXECUTION_CLASS).includes(executionClass)) {
        throw new Error('INVALID_OPERATION_EXECUTION_CLASS');
      }
      const shouldWrapInTransaction = executionClass === EXECUTION_CLASS.TRANSACTIONAL_MUTATION;
      transactional = shouldWrapInTransaction;

      let captured;
      if (shouldWrapInTransaction) {
        captured = await runInTransaction(
          async (tx) => {
            callbackReturned = false;
            // Acquire a transactional write fence on OperationRequest inside the active transaction
            await assertOperationOwnershipInTransaction(operation._id, {
              ...ownershipContext,
              session: tx.session
            });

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
                businessStarted = true;
                await handler(req, innerCaptured);
              }
            );
            if (innerCaptured.payload === undefined) {
              throw new Error(`IDEMPOTENT_HANDLER_WITHOUT_RESPONSE:${scope}`);
            }
            const resourceRefs =
              typeof options.extractResourceRefs === 'function'
                ? options.extractResourceRefs(innerCaptured.payload, req)
                : null;
            await completeOperation(
              operation._id,
              {
                status: innerCaptured.statusCode,
                payload: innerCaptured.payload,
                resourceRefs
              },
              { ...ownershipContext, session: tx.session }
            );
            callbackReturned = true;
            return innerCaptured;
          },
          {
            startSession: options.startSession,
            operationRequestId: operation._id,
            operationOwnership: req.operationOwnership,
            protectedMutation: true
          },
          {
            ...(options.transactionOptions ?? {}),
            protectedMutation: true
          }
        );
      } else {
        captured = captureResponse(res);
        let stagedCompletionPerformed = false;
        if (options.stagedAtomicCompletion) {
          if (executionClass !== EXECUTION_CLASS.EXTERNAL_EFFECT_STAGED) throw new Error('INVALID_STAGED_EXECUTION_CLASS');
          req.completeStagedOperation = async (session) => {
            if (!session?.inTransaction?.() || captured.payload === undefined) throw new Error('STAGED_COMPLETION_REQUIRES_TRANSACTION_AND_RESPONSE');
            await completeOperation(operation._id, {
              status: captured.statusCode, payload: captured.payload,
              resourceRefs: options.extractResourceRefs?.(captured.payload, req) ?? null
            }, { ...ownershipContext, session });
            stagedCompletionPerformed = true;
          };
        }
        await runWithRequestContext(
          {
            ...getRequestContext(),
            operationRequestId: operation._id,
            operationOwnership: req.operationOwnership,
            isProtectedMutation: true,
            executionClass
          },
          async () => {
            businessStarted = true;
            await handler(req, captured);
          }
        );
        if (captured.payload === undefined) {
          throw new Error(`IDEMPOTENT_HANDLER_WITHOUT_RESPONSE:${scope}`);
        }
        const resourceRefs =
          typeof options.extractResourceRefs === 'function'
            ? options.extractResourceRefs(captured.payload, req)
            : null;
        if (options.stagedAtomicCompletion) {
          if (!stagedCompletionPerformed) throw new Error('STAGED_COMPLETION_NOT_PERFORMED');
        } else {
          await completeOperation(
            operation._id,
            { status: captured.statusCode, payload: captured.payload, resourceRefs },
            ownershipContext
          );
        }
      }

      completed = true;
      if (res.headersSent || res.writableEnded || res.destroyed) {
        // Durable outcome is already committed and replayable; never attempt a second HTTP response.
        return undefined;
      }
      for (const [name, value] of captured.headers) res.set(name, value);
      return res.status(captured.statusCode).json(captured.payload);
    } catch (error) {
      const ambiguous = isUnknownOutcomeError(error) ||
        (businessStarted && (!transactional || callbackReturned));
      if (ownsOperation && !completed && operation?._id) {
        const ownershipContext = {
          operationModel: options.operationModel,
          leaseOwner,
          fencingToken
        };
        if (ambiguous && error?.code !== 'OPERATION_OWNERSHIP_LOST') {
          await markOperationUnknownOutcome(
            operation._id,
            {
              code: error.code ?? 'UNKNOWN_OPERATION_OUTCOME',
              status: error.status ?? 503,
              message: 'Operation outcome requires reconciliation'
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
            { ...ownershipContext, failureProof: businessStarted ? 'TRANSACTION_ABORTED' : 'NOT_STARTED' }
          ).catch((recordErr) => {
            console.error('[IDEMPOTENCY] Failed to mark FAILED:', recordErr?.message);
          });
        }
      }
      if (res.headersSent || res.writableEnded || res.destroyed) return undefined;
      if (ownsOperation && !completed && ambiguous && !isUnknownOutcomeError(error)) {
        return next(new ApiError({ code: 'UNKNOWN_OPERATION_OUTCOME', status: 503,
          messageAr: 'نتيجة العملية غير مؤكدة، راجع حالتها قبل إعادة التنفيذ', retryable: false,
          details: { unknownOutcome: true } }));
      }
      return next(error);
    }
  };
  Object.defineProperty(middleware, 'operationScope', { value: scope });
  return middleware;
}
