import mongoose from 'mongoose';

const TRANSIENT_LABEL = 'TransientTransactionError';
const UNKNOWN_COMMIT_LABEL = 'UnknownTransactionCommitResult';

export const isTransientTransactionError = (error) =>
  Boolean(error?.hasErrorLabel?.(TRANSIENT_LABEL));
export const isUnknownCommitResult = (error) =>
  Boolean(error?.hasErrorLabel?.(UNKNOWN_COMMIT_LABEL));

/**
 * PRD-D17: Detects when MongoDB is running as a standalone node without a Replica Set
 * so runInTransaction can fall back cleanly without crashing local/test environments.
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

export async function executeWithOCCRetry(fn, options = {}) {
  const maxRetries = options.maxRetries ?? 2;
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

export async function runInTransaction(work, context = {}, options = {}) {
  if (context.session !== undefined) return work(context);
  const maxAttempts = options.maxAttempts ?? 3;
  const startSession =
    options.startSession ?? context.startSession ?? (() => mongoose.startSession());
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const session = await startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await work({ ...context, session, transactionAttempt: attempt });
      }, options.transactionOptions);
      return result;
    } catch (error) {
      if (isStandaloneTopologyTransactionError(error) && options.allowStandaloneFallback !== false) {
        return await work({
          ...context,
          session: null,
          transactionAttempt: attempt,
          standaloneFallback: true
        });
      }
      lastError = error;
      if (isUnknownCommitResult(error) && options.resolveUnknownCommit) {
        const resolved = await options.resolveUnknownCommit(error, context);
        if (resolved !== undefined) return resolved;
      }
      const canRetryOCC = options.retryOnOCC && isOCCConflictError(error);
      const canRetryTransient = isTransientTransactionError(error);
      const canRetryDuplicate = options.retryDuplicateKeys && error?.code === 11000;
      if ((!canRetryTransient && !canRetryDuplicate && !canRetryOCC) || attempt === maxAttempts) {
        throw error;
      }
      if (canRetryOCC) {
        await new Promise((resolve) =>
          setTimeout(resolve, 20 * attempt + Math.floor(Math.random() * 20))
        );
      }
    } finally {
      await session.endSession();
    }
  }
  throw lastError;
}
