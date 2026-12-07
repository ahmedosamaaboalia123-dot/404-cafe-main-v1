import mongoose from 'mongoose';
import { ApiError } from '../http/api-error.js';
import { getRequestContext, runWithRequestContext } from '../context/request-context.js';
import { getMongoTopologyState } from './mongoose.js';

const TRANSIENT_LABEL = 'TransientTransactionError';
const UNKNOWN_COMMIT_LABEL = 'UnknownTransactionCommitResult';

let activeTransactions = 0;
const drainWaiters = new Set();

function notifyIfDrained() {
  if (activeTransactions > 0) return;
  for (const resolve of drainWaiters) resolve();
  drainWaiters.clear();
}

export function getActiveTransactionCount() {
  return activeTransactions;
}

export function getPendingDrainWaiterCount() {
  return drainWaiters.size;
}

export async function waitForActiveTransactions(timeoutMs = 10_000) {
  if (activeTransactions <= 0) return { drained: true, remaining: 0 };
  let timer;
  let onDrained;
  try {
    await Promise.race([
      new Promise((resolve) => {
        onDrained = resolve;
        drainWaiters.add(onDrained);
      }),
      new Promise((resolve) => {
        timer = setTimeout(resolve, Math.max(1, Number(timeoutMs) || 10_000));
        timer.unref?.();
      })
    ]);
  } finally {
    clearTimeout(timer);
    if (onDrained) drainWaiters.delete(onDrained);
  }
  return { drained: activeTransactions <= 0, remaining: activeTransactions };
}

export const isTransientTransactionError = (error) =>
  Boolean(error?.hasErrorLabel?.(TRANSIENT_LABEL));

export const isUnknownCommitResult = (error) =>
  Boolean(error?.hasErrorLabel?.(UNKNOWN_COMMIT_LABEL));

/**
 * Detects when MongoDB is running as a standalone node without a Replica Set.
 */
export const isStandaloneTopologyTransactionError = (error) => {
  const msg = String(error?.message ?? '');
  return (
    error?.code === 20 ||
    error?.codeName === 'IllegalOperation' ||
    msg.includes('Transaction numbers are only allowed on a replica set member or mongos') ||
    msg.includes('transactions are not supported')
  );
};

// EMP-D10 & PRD-D10: Centralized OCC conflict detection across version errors and MongoDB write conflicts
export const isOCCConflictError = (error) =>
  Boolean(
    error?.code === 'EMPLOYEE_VERSION_CONFLICT' ||
      error?.code === 'DRAWER_SHIFT_VERSION_CONFLICT' ||
      error?.code === 'PRODUCT_VERSION_CONFLICT' ||
      error?.code === 'SIZE_VERSION_CONFLICT' ||
      error?.code === 'TYPE_VERSION_CONFLICT' ||
      error?.code === 'CATEGORY_VERSION_CONFLICT' ||
      error?.code === 'ADDON_VERSION_CONFLICT' ||
      (typeof error?.code === 'string' && error.code.endsWith('_VERSION_CONFLICT')) ||
      error?.code === 'VERSION_CONFLICT' ||
      error?.name === 'VersionError' ||
      error?.codeName === 'WriteConflict' ||
      (error?.status === 409 && error?.retryable)
  );

export function classifyTransactionError(error) {
  if (isUnknownCommitResult(error)) return 'UNKNOWN_COMMIT';
  if (isStandaloneTopologyTransactionError(error)) return 'STANDALONE_UNSUPPORTED';
  if (isTransientTransactionError(error)) return 'TRANSIENT';
  if (isOCCConflictError(error)) return 'OCC_CONFLICT';
  if (error?.code === 11000) return 'DUPLICATE_KEY';
  if (error?.code === 'REQUEST_TIMEOUT' || error?.code === 'REQUEST_DEADLINE_EXCEEDED') {
    return 'DEADLINE_EXCEEDED';
  }
  if (error?.status === 400 || error?.status === 422) return 'VALIDATION';
  if (error?.status === 401 || error?.status === 403) return 'AUTHORIZATION';
  if (error?.status === 409) return 'BUSINESS_CONFLICT';
  return 'FATAL';
}

function isProductionRuntime(context, options) {
  const env = options.environment ?? context.environment ?? process.env.NODE_ENV;
  return env === 'production';
}

function isTestRuntime(context, options) {
  const env = options.environment ?? context.environment ?? process.env.NODE_ENV;
  return env === 'test';
}

function canUseStandaloneFallback(context, options) {
  if (isProductionRuntime(context, options)) return false;
  if (options.protectedMutation === true || context.protectedMutation === true) return false;
  if (options.allowStandaloneFallback === true) return true;
  if (options.allowStandaloneFallback === false) return false;
  return process.env.ALLOW_STANDALONE_TRANSACTION_FALLBACK === 'true';
}

function resolveDeadlineAndSignal(context, options) {
  const reqCtx = getRequestContext();
  const candidates = [reqCtx?.deadlineAt, context.deadlineAt, options.deadlineAt].filter(
    (v) => typeof v === 'number' && Number.isFinite(v)
  );
  // Always honor the earliest (original) deadline across nested calls
  const deadlineAt = candidates.length > 0 ? Math.min(...candidates) : null;
  const signal = options.signal ?? context.signal ?? reqCtx?.signal ?? null;
  return { deadlineAt, signal };
}

function assertDeadlineNotExceeded(deadlineAt, signal, stage = 'pre-execution') {
  if (deadlineAt && Date.now() >= deadlineAt) {
    throw new ApiError({
      code: 'REQUEST_TIMEOUT',
      status: 503,
      messageAr: 'انتهت مهلة تنفيذ العملية قبل إتمامها',
      retryable: false,
      details: { stage, deadlineExceeded: true }
    });
  }
  if (signal?.aborted) {
    throw new ApiError({
      code: 'REQUEST_ABORTED',
      status: 503,
      messageAr: 'تم إلغاء الطلب قبل إتمام المعاملة',
      retryable: false,
      details: { stage, aborted: true }
    });
  }
}

export function classifyInheritedSession(session, context = {}, options = {}) {
  if (session === undefined) return 'NONE';
  if (session === null) return 'EXPLICIT_NULL';
  if (typeof session !== 'object') return 'INVALID';
  if (session.hasEnded === true) return 'ENDED';
  if (typeof session.inTransaction === 'function') {
    return session.inTransaction() ? 'ACTIVE_TRANSACTION' : 'INACTIVE_SESSION';
  }
  // Legacy empty stub `{}` used by existing unit tests ONLY under NODE_ENV=test
  if (
    isTestRuntime(context, options) &&
    options.strictSessionValidation !== true &&
    Object.keys(session).length === 0
  ) {
    return 'TEST_STUB_SESSION';
  }
  return 'INVALID';
}

export function extractDuplicateIndexName(error) {
  if (typeof error?.indexName === 'string' && error.indexName.trim()) {
    return error.indexName.trim();
  }
  const msg = String(error?.message ?? '');
  const match = msg.match(/index:\s+([^\s]+)\s+dup key/);
  if (match?.[1]) {
    return match[1].trim();
  }
  if (error?.keyPattern && typeof error.keyPattern === 'object') {
    const keys = Object.keys(error.keyPattern);
    if (keys.length > 0) {
      return keys.map((k) => `${k}_${error.keyPattern[k]}`).join('_');
    }
  }
  return null;
}

export function isDuplicateIndexRetryable(error, allowedIndexes) {
  // P01-F08: Fail-closed — never retry duplicate-key errors unless an explicit allowlist is supplied.
  if (!Array.isArray(allowedIndexes) || allowedIndexes.length === 0) return false;
  const extracted = extractDuplicateIndexName(error);
  if (!extracted) return false;
  return allowedIndexes.some((allowed) => {
    if (typeof allowed !== 'string' || !allowed.trim()) return false;
    const normalized = allowed.trim();
    return extracted === normalized || extracted.endsWith(`.${normalized}`);
  });
}

export async function executeWithOCCRetry(fn, options = {}) {
  const maxRetries = Math.min(Math.max(0, options.maxRetries ?? 2), 5);
  const initialDelayMs = options.initialDelayMs ?? 40;
  const { deadlineAt, signal } = resolveDeadlineAndSignal({}, options);
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    assertDeadlineNotExceeded(deadlineAt, signal, 'occ-retry');
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (!isOCCConflictError(error) || attempt === maxRetries) {
        throw error;
      }
      const delay = initialDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 20);
      if (deadlineAt && Date.now() + delay >= deadlineAt) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

export async function runInTransaction(work, context = {}, options = {}) {
  const reqCtx = getRequestContext();
  const { deadlineAt, signal } = resolveDeadlineAndSignal(context, options);

  // Prevent explicit null or inactive session from overriding a valid inherited ALS transaction
  const alsSession = reqCtx?.session;
  const explicitSession = context.session;
  let inheritedSession = explicitSession !== undefined ? explicitSession : alsSession;
  if (
    explicitSession === undefined &&
    alsSession !== undefined
  ) {
    inheritedSession = alsSession;
  }

  const sessionState = classifyInheritedSession(inheritedSession, context, options);

  // Case 1: Caller or request context supplied a session — validate strictly
  if (sessionState !== 'NONE') {
    assertDeadlineNotExceeded(deadlineAt, signal, 'inherited-session');

    if (sessionState === 'EXPLICIT_NULL') {
      if (
        !isProductionRuntime(context, options) &&
        options.protectedMutation !== true &&
        context.protectedMutation !== true &&
        (context.allowNonTransactional === true || options.allowNonTransactional === true)
      ) {
        return work({ ...context, session: null, deadlineAt, signal });
      }
      throw new ApiError({
        code: 'TRANSACTIONS_UNAVAILABLE',
        status: 503,
        messageAr: 'المعاملات الذرية غير متاحة لهذه العملية حالياً',
        retryable: true
      });
    }

    if (sessionState === 'ENDED' || sessionState === 'INVALID') {
      throw new ApiError({
        code: 'TRANSACTION_SESSION_INVALID',
        status: 503,
        messageAr: 'جلسة قاعدة البيانات غير صالحة أو منتهية ولا يمكن إتمام المعاملة',
        retryable: true,
        details: { sessionState }
      });
    }

    if (sessionState === 'INACTIVE_SESSION') {
      throw new ApiError({
        code: 'TRANSACTION_SESSION_INACTIVE',
        status: 503,
        messageAr: 'جلسة قاعدة البيانات لا تحتوي على معاملة ذرية نشطة',
        retryable: true,
        details: { sessionState }
      });
    }

    // ACTIVE_TRANSACTION or TEST_STUB_SESSION: reuse without starting, committing, or ending
    return work({
      ...context,
      session: inheritedSession,
      ownsTransaction: false,
      ...(deadlineAt ? { deadlineAt } : {}),
      ...(signal ? { signal } : {})
    });
  }

  // Case 2: Production topology guard before starting a new transaction
  if (
    isProductionRuntime(context, options) &&
    !options.startSession &&
    !context.startSession
  ) {
    const topo = getMongoTopologyState();
    if (topo.transactionsSupported === false) {
      throw new ApiError({
        code: 'TRANSACTIONS_UNAVAILABLE',
        status: 503,
        messageAr: 'قاعدة البيانات الحالية لا تدعم المعاملات الذرية المطلوبة للإنتاج',
        retryable: true
      });
    }
  }

  const maxAttempts = Math.min(Math.max(1, options.maxAttempts ?? 3), 5);
  const startSession =
    options.startSession ?? context.startSession ?? (() => mongoose.startSession());
  let lastError;
  let totalCallbackInvocations = 0;

  activeTransactions += 1;
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      assertDeadlineNotExceeded(deadlineAt, signal, 'before-session');
      if (totalCallbackInvocations >= maxAttempts) {
        throw (
          lastError ??
          new ApiError({
            code: 'TRANSACTION_RETRY_BUDGET_EXCEEDED',
            status: 503,
            messageAr: 'تم استنفاد الحد الأقصى لمحاولات تنفيذ المعاملة',
            retryable: true
          })
        );
      }

      let session = null;
      let primaryError = null;
      try {
        session = await startSession();
        let result;
        await session.withTransaction(async () => {
          totalCallbackInvocations += 1;
          if (totalCallbackInvocations > maxAttempts) {
            throw new ApiError({
              code: 'TRANSACTION_RETRY_BUDGET_EXCEEDED',
              status: 503,
              messageAr: 'تم استنفاد الحد الأقصى لمحاولات تنفيذ المعاملة',
              retryable: true
            });
          }
          assertDeadlineNotExceeded(deadlineAt, signal, 'before-callback');

          const txContext = {
            ...context,
            session,
            transactionAttempt: totalCallbackInvocations,
            ownsTransaction: true,
            ...(deadlineAt ? { deadlineAt } : {}),
            ...(signal ? { signal } : {})
          };

          result = await runWithRequestContext(
            {
              ...reqCtx,
              session,
              ...(deadlineAt ? { deadlineAt } : {}),
              ...(signal ? { signal } : {}),
              ...(context.operationRequestId
                ? { operationRequestId: context.operationRequestId }
                : {}),
              ...(context.operationOwnership
                ? { operationOwnership: context.operationOwnership }
                : {})
            },
            () => work(txContext)
          );

          // Pre-commit deadline & cancellation check while abort is still conclusively safe
          assertDeadlineNotExceeded(deadlineAt, signal, 'before-commit');
        }, options.transactionOptions);
        return result;
      } catch (error) {
        primaryError = error;
        const kind = classifyTransactionError(error);

        if (kind === 'STANDALONE_UNSUPPORTED') {
          if (canUseStandaloneFallback(context, options)) {
            return await work({
              ...context,
              session: null,
              transactionAttempt: totalCallbackInvocations,
              standaloneFallback: true,
              allowNonTransactional: true
            });
          }
          throw new ApiError({
            code: 'TRANSACTIONS_UNAVAILABLE',
            status: 503,
            messageAr: 'قاعدة البيانات لا تدعم المعاملات الذرية المطلوبة لتنفيذ العملية بأمان',
            retryable: true,
            cause: error
          });
        }

        lastError = error;

        if (kind === 'UNKNOWN_COMMIT') {
          if (typeof options.resolveUnknownCommit === 'function') {
            const resolved = await options.resolveUnknownCommit(error, context);
            if (resolved !== undefined) return resolved;
          }
          throw new ApiError({
            code: 'UNKNOWN_OPERATION_OUTCOME',
            status: 503,
            messageAr: 'تعذّر التحقق من اكتمال العملية بعد الإرسال؛ لا تُعد الإرسال قبل مراجعة الحالة',
            retryable: false,
            details: { unknownOutcome: true },
            cause: error
          });
        }

        if (kind === 'DEADLINE_EXCEEDED' || error?.code === 'REQUEST_ABORTED' || error?.code === 'TRANSACTION_RETRY_BUDGET_EXCEEDED') {
          throw error;
        }

        const canRetryTransient = kind === 'TRANSIENT';
        const canRetryOCC =
          options.retryOnOCC === true &&
          kind === 'OCC_CONFLICT' &&
          error?.codeName === 'WriteConflict';
        const canRetryDuplicate =
          options.retryDuplicateKeys === true &&
          kind === 'DUPLICATE_KEY' &&
          isDuplicateIndexRetryable(error, options.retryableDuplicateIndexes);

        if (
          (!canRetryTransient && !canRetryDuplicate && !canRetryOCC) ||
          attempt === maxAttempts ||
          totalCallbackInvocations >= maxAttempts
        ) {
          throw error;
        }

        const backoffMs =
          Math.min(250, 25 * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 25);
        if (deadlineAt && Date.now() + backoffMs >= deadlineAt) {
          throw new ApiError({
            code: 'REQUEST_TIMEOUT',
            status: 503,
            messageAr: 'انتهت مهلة تنفيذ العملية قبل إعادة المحاولة',
            retryable: false,
            details: { stage: 'retry-backoff', deadlineExceeded: true },
            cause: error
          });
        }
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      } finally {
        try {
          if (typeof session?.endSession === 'function') {
            await session.endSession();
          }
        } catch {
          // Never mask the primary transaction error or discard an already-committed result
          // if session cleanup fails.
        }
      }
    }
    throw lastError;
  } finally {
    activeTransactions = Math.max(0, activeTransactions - 1);
    notifyIfDrained();
  }
}
