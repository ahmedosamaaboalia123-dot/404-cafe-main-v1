import mongoose from 'mongoose';
import { ApiError } from '../http/api-error.js';
import { getRequestContext } from '../context/request-context.js';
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

export async function waitForActiveTransactions(timeoutMs = 10_000) {
  if (activeTransactions <= 0) return { drained: true, remaining: 0 };
  let timer;
  try {
    await Promise.race([
      new Promise((resolve) => drainWaiters.add(resolve)),
      new Promise((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      })
    ]);
  } finally {
    clearTimeout(timer);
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

function canUseStandaloneFallback(context, options) {
  if (isProductionRuntime(context, options)) return false;
  if (options.allowStandaloneFallback === true) return true;
  if (options.allowStandaloneFallback === false) return false;
  return process.env.ALLOW_STANDALONE_TRANSACTION_FALLBACK === 'true';
}

function assertDeadlineNotExceeded(context, options) {
  const reqCtx = getRequestContext();
  const deadlineAt = options.deadlineAt ?? context.deadlineAt ?? reqCtx?.deadlineAt;
  if (deadlineAt && Date.now() >= deadlineAt) {
    throw new ApiError({
      code: 'REQUEST_TIMEOUT',
      status: 503,
      messageAr: 'انتهت مهلة تنفيذ العملية قبل إتمامها',
      retryable: true
    });
  }
  const signal = options.signal ?? context.signal ?? reqCtx?.signal;
  if (signal?.aborted) {
    throw new ApiError({
      code: 'REQUEST_ABORTED',
      status: 503,
      messageAr: 'تم إلغاء الطلب قبل بدء المعاملة',
      retryable: true
    });
  }
}

export async function executeWithOCCRetry(fn, options = {}) {
  const maxRetries = Math.min(Math.max(0, options.maxRetries ?? 2), 5);
  const initialDelayMs = options.initialDelayMs ?? 40;
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (!isOCCConflictError(error) || attempt === maxRetries) {
        throw error;
      }
      const delay = initialDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 20);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

function isDuplicateIndexRetryable(error, allowedIndexes) {
  if (!Array.isArray(allowedIndexes) || allowedIndexes.length === 0) return true;
  const msg = String(error?.message ?? '');
  return allowedIndexes.some((idx) => msg.includes(idx));
}

export async function runInTransaction(work, context = {}, options = {}) {
  const reqCtx = getRequestContext();
  const inheritedSession = context.session !== undefined ? context.session : reqCtx?.session;

  // Case 1: Caller supplied an explicit session — verify ownership & validity
  if (inheritedSession !== undefined) {
    if (inheritedSession === null) {
      if (
        !isProductionRuntime(context, options) &&
        (context.allowNonTransactional === true || options.allowNonTransactional === true)
      ) {
        return work({ ...context, session: null });
      }
      throw new ApiError({
        code: 'TRANSACTIONS_UNAVAILABLE',
        status: 503,
        messageAr: 'المعاملات الذرية غير متاحة لهذه العملية حالياً',
        retryable: true
      });
    }
    if (inheritedSession.hasEnded === true) {
      throw new ApiError({
        code: 'TRANSACTION_SESSION_INVALID',
        status: 503,
        messageAr: 'جلسة قاعدة البيانات منتهية ولا يمكن إتمام المعاملة',
        retryable: true
      });
    }
    return work({ ...context, session: inheritedSession });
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

  activeTransactions += 1;
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      assertDeadlineNotExceeded(context, options);
      const session = await startSession();
      let primaryError = null;
      try {
        let result;
        await session.withTransaction(async () => {
          result = await work({
            ...context,
            session,
            transactionAttempt: attempt,
            ownsTransaction: true
          });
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
              transactionAttempt: attempt,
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

        const canRetryTransient = kind === 'TRANSIENT';
        const canRetryOCC = options.retryOnOCC === true && kind === 'OCC_CONFLICT';
        const canRetryDuplicate =
          options.retryDuplicateKeys === true &&
          kind === 'DUPLICATE_KEY' &&
          isDuplicateIndexRetryable(error, options.retryableDuplicateIndexes);

        if ((!canRetryTransient && !canRetryDuplicate && !canRetryOCC) || attempt === maxAttempts) {
          throw error;
        }

        const backoffMs =
          Math.min(250, 25 * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 25);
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
