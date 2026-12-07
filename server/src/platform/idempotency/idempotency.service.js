import { createHash, randomUUID } from 'node:crypto';
import { ApiError } from '../http/api-error.js';
import { redactSensitive } from '../observability/redact.js';
import { OperationRequest } from './operation-request.model.js';

const MAX_RESERVE_ATTEMPTS = 5;
const DEFAULT_COMPLETED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const DEFAULT_FAILED_RETENTION_MS = 24 * 60 * 60 * 1000; // 24 hours

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .filter((key) => value[key] !== undefined)
        .sort()
        .map((key) => [key, canonicalize(value[key])])
    );
  }
  return value;
}

export function hashCanonicalRequest(input) {
  return createHash('sha256')
    .update(JSON.stringify(canonicalize(input)))
    .digest('hex');
}

export function createLeaseOwner(prefix = 'op') {
  return `${prefix}-${process.pid}-${randomUUID()}`;
}

function requireOwnershipFilter(operationId, context = {}) {
  if (!operationId) {
    throw new ApiError({
      code: 'OPERATION_OWNERSHIP_REQUIRED',
      status: 409,
      messageAr: 'معرف العملية مطلوب للتحقق من ملكية التنفيذ',
      retryable: false
    });
  }
  const leaseOwner = context.leaseOwner;
  const fencingToken = context.fencingToken;
  if (typeof leaseOwner !== 'string' || !leaseOwner.trim()) {
    throw new ApiError({
      code: 'OPERATION_OWNERSHIP_REQUIRED',
      status: 409,
      messageAr: 'هوية مالك القفل مطلوبة لتحديث حالة العملية',
      retryable: false
    });
  }
  if (!Number.isInteger(fencingToken) || fencingToken < 1) {
    throw new ApiError({
      code: 'OPERATION_OWNERSHIP_REQUIRED',
      status: 409,
      messageAr: 'رمز العزل (fencingToken) غير صالح أو مفقود',
      retryable: false
    });
  }
  return {
    _id: operationId,
    status: 'PROCESSING',
    leaseOwner: leaseOwner.trim(),
    fencingToken
  };
}

export async function beginOperation(input, context = {}) {
  const model = context.operationModel ?? OperationRequest;
  const filter = { actorId: input.actorId, scope: input.scope, key: input.key };
  const leaseMs = Math.max(1_000, Number(input.leaseMs) || 30_000);
  const leaseOwner = input.leaseOwner ?? context.leaseOwner ?? createLeaseOwner('req');

  for (let attempt = 1; attempt <= MAX_RESERVE_ATTEMPTS; attempt += 1) {
    const now = context.now ?? new Date();
    const existing = await model.findOne(filter, null, { session: context.session });

    if (existing) {
      // Request hash is strictly IMMUTABLE for a given (actorId, scope, key).
      if (existing.requestHash !== input.requestHash) {
        throw new ApiError({
          code: 'IDEMPOTENCY_KEY_REUSED',
          status: 409,
          messageAr: 'مفتاح العملية مستخدم لطلب مختلف'
        });
      }

      if (existing.status === 'COMPLETED') {
        return { state: 'COMPLETED', operation: existing };
      }

      if (existing.status === 'UNKNOWN_OUTCOME') {
        return { state: 'UNKNOWN_OUTCOME', operation: existing };
      }

      if (existing.status === 'PROCESSING') {
        const leaseExpired = existing.leaseUntil && new Date(existing.leaseUntil) <= now;
        if (!leaseExpired) {
          return { state: 'PROCESSING', operation: existing };
        }

        // Lease expiration alone is NOT proof of rollback; only reclaim if explicitly authorized
        // by a verified recovery caller; otherwise transition to UNKNOWN_OUTCOME safely.
        const currentToken = existing.fencingToken ?? 1;
        if (input.allowExpiredLeaseReclaim === true) {
          const reclaimed = await model.findOneAndUpdate(
            {
              _id: existing._id,
              status: 'PROCESSING',
              requestHash: input.requestHash,
              leaseUntil: { $lte: now },
              ...(existing.fencingToken != null ? { fencingToken: currentToken } : {})
            },
            {
              $set: {
                leaseOwner,
                leaseUntil: new Date(now.getTime() + leaseMs),
                lastProgressAt: now
              },
              $inc: { fencingToken: 1, attemptCount: 1 }
            },
            { new: true, session: context.session }
          );
          if (reclaimed) {
            return { state: 'NEW', operation: reclaimed, leaseOwner };
          }
          // Conditional reclaim lost race: reload authoritative record
          const latest = await model.findOne(filter, null, { session: context.session });
          if (latest) return { state: latest.status, operation: latest };
          continue;
        }

        const markedUnknown = await model.findOneAndUpdate(
          {
            _id: existing._id,
            status: 'PROCESSING',
            leaseUntil: { $lte: now },
            ...(existing.fencingToken != null ? { fencingToken: currentToken } : {})
          },
          {
            $set: {
              status: 'UNKNOWN_OUTCOME',
              unknownOutcomeAt: now,
              expiresAt: null
            }
          },
          { new: true, session: context.session }
        );
        if (markedUnknown) {
          return { state: 'UNKNOWN_OUTCOME', operation: markedUnknown };
        }
        const latest = await model.findOne(filter, null, { session: context.session });
        if (latest) return { state: latest.status, operation: latest };
        continue;
      }

      if (existing.status === 'FAILED') {
        const canReclaimFailed =
          input.allowRetryOnFailed === true && existing.errorSnapshot?.retryable !== false;
        if (!canReclaimFailed) {
          return { state: 'FAILED', operation: existing };
        }
        const currentToken = existing.fencingToken ?? 1;
        const reclaimed = await model.findOneAndUpdate(
          {
            _id: existing._id,
            status: 'FAILED',
            requestHash: input.requestHash,
            ...(existing.fencingToken != null ? { fencingToken: currentToken } : {})
          },
          {
            $set: {
              status: 'PROCESSING',
              leaseOwner,
              leaseUntil: new Date(now.getTime() + leaseMs),
              lastProgressAt: now,
              failedAt: null,
              errorSnapshot: null,
              expiresAt: null
            },
            $inc: { fencingToken: 1, attemptCount: 1 }
          },
          { new: true, session: context.session }
        );
        if (reclaimed) {
          return { state: 'NEW', operation: reclaimed, leaseOwner };
        }
        const latest = await model.findOne(filter, null, { session: context.session });
        if (latest) return { state: latest.status, operation: latest };
        continue;
      }

      return { state: existing.status, operation: existing };
    }

    try {
      const [operation] = await model.create(
        [
          {
            ...filter,
            requestHash: input.requestHash,
            status: 'PROCESSING',
            leaseOwner,
            fencingToken: 1,
            attemptCount: 1,
            lastProgressAt: now,
            leaseUntil: new Date(now.getTime() + leaseMs),
            expiresAt: null
          }
        ],
        { session: context.session }
      );
      return { state: 'NEW', operation, leaseOwner };
    } catch (error) {
      if (error?.code !== 11000) throw error;
      if (attempt === MAX_RESERVE_ATTEMPTS) {
        throw new ApiError({
          code: 'OPERATION_RESERVATION_CONFLICT',
          status: 409,
          messageAr: 'تعذّر حجز مفتاح العملية بسبب تعارض متزامن، أعد المحاولة',
          retryable: true,
          cause: error
        });
      }
    }
  }

  throw new ApiError({
    code: 'OPERATION_RESERVATION_CONFLICT',
    status: 409,
    messageAr: 'تعذّر حجز مفتاح العملية، أعد المحاولة',
    retryable: true
  });
}

export async function assertOperationOwnershipInTransaction(operationId, context = {}) {
  const model = context.operationModel ?? OperationRequest;
  const now = context.now ?? new Date();
  const filter = requireOwnershipFilter(operationId, context);
  const fenced = await model.findOneAndUpdate(
    filter,
    { $set: { lastProgressAt: now } },
    { new: true, session: context.session }
  );
  if (!fenced) {
    throw new ApiError({
      code: 'OPERATION_OWNERSHIP_LOST',
      status: 409,
      messageAr: 'فقدت هذه المحاولة ملكية العملية قبل بدء التنفيذ الذري',
      retryable: false
    });
  }
  return fenced;
}

export async function renewOperationLease(operationId, leaseMs = 30_000, context = {}) {
  const model = context.operationModel ?? OperationRequest;
  const now = context.now ?? new Date();
  const filter = requireOwnershipFilter(operationId, context);
  const updated = await model.findOneAndUpdate(
    filter,
    {
      $set: {
        leaseUntil: new Date(now.getTime() + leaseMs),
        lastProgressAt: now
      }
    },
    { new: true, session: context.session }
  );
  if (!updated) {
    throw new ApiError({
      code: 'OPERATION_OWNERSHIP_LOST',
      status: 409,
      messageAr: 'فقدت هذه المحاولة ملكية العملية قبل اكتمالها',
      retryable: false
    });
  }
  return updated;
}

export async function completeOperation(operationId, responseSnapshot, context = {}) {
  const model = context.operationModel ?? OperationRequest;
  const now = context.now ?? new Date();
  const filter = requireOwnershipFilter(operationId, context);
  const replayRetentionMs = context.completedRetentionMs ?? DEFAULT_COMPLETED_RETENTION_MS;
  const permanentDeduplication = context.permanentDeduplication !== false;
  const sanitizedPayload = redactSensitive(responseSnapshot.payload);
  const updated = await model.findOneAndUpdate(
    filter,
    {
      $set: {
        status: 'COMPLETED',
        responseStatus: responseSnapshot.status,
        responsePayload: sanitizedPayload,
        responsePayloadCompacted: false,
        replayExpiresAt: new Date(now.getTime() + replayRetentionMs),
        permanentDeduplication,
        ...(responseSnapshot.resourceRefs ? { resourceRefs: responseSnapshot.resourceRefs } : {}),
        completedAt: now,
        lastProgressAt: now,
        // Permanent financial operations NEVER expire via TTL; only explicitly non-permanent ones do.
        expiresAt: permanentDeduplication ? null : new Date(now.getTime() + replayRetentionMs)
      }
    },
    { new: true, session: context.session }
  );
  if (!updated) {
    throw new ApiError({
      code: 'OPERATION_OWNERSHIP_LOST',
      status: 409,
      messageAr: 'تعذّر تثبيت نتيجة العملية لفقدان ملكية التنفيذ',
      retryable: false
    });
  }
  return updated;
}

export async function failOperation(operationId, errorSnapshot, context = {}) {
  const model = context.operationModel ?? OperationRequest;
  const now = context.now ?? new Date();
  const filter = requireOwnershipFilter(operationId, context);
  const retentionMs = context.failedRetentionMs ?? DEFAULT_FAILED_RETENTION_MS;
  const updated = await model.findOneAndUpdate(
    filter,
    {
      $set: {
        status: 'FAILED',
        permanentDeduplication: false,
        errorSnapshot: redactSensitive(errorSnapshot),
        failedAt: now,
        lastProgressAt: now,
        expiresAt: new Date(now.getTime() + retentionMs)
      }
    },
    { new: true, session: context.session }
  );
  if (!updated) {
    throw new ApiError({
      code: 'OPERATION_OWNERSHIP_LOST',
      status: 409,
      messageAr: 'تعذّر تسجيل فشل العملية لأن ملكيتها تغيرت أو تم تثبيتها بالفعل',
      retryable: false
    });
  }
  return updated;
}

export async function markOperationUnknownOutcome(operationId, errorSnapshot, context = {}) {
  const model = context.operationModel ?? OperationRequest;
  const now = context.now ?? new Date();
  const filter = requireOwnershipFilter(operationId, context);
  const updated = await model.findOneAndUpdate(
    filter,
    {
      $set: {
        status: 'UNKNOWN_OUTCOME',
        permanentDeduplication: true,
        errorSnapshot: redactSensitive(errorSnapshot),
        unknownOutcomeAt: now,
        lastProgressAt: now,
        expiresAt: null
      }
    },
    { new: true, session: context.session }
  );
  if (!updated) {
    throw new ApiError({
      code: 'OPERATION_OWNERSHIP_LOST',
      status: 409,
      messageAr: 'تعذّر تحديث حالة العملية إلى نتيجة غير مؤكدة لفقدان الملكية',
      retryable: false
    });
  }
  return updated;
}

export async function compactExpiredReplayPayloads({
  now = new Date(),
  limit = 100,
  operationModel = OperationRequest
} = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 500);
  const candidates = await operationModel
    .find({
      status: 'COMPLETED',
      permanentDeduplication: true,
      responsePayloadCompacted: { $ne: true },
      replayExpiresAt: { $lte: now }
    })
    .select({ _id: 1 })
    .limit(safeLimit)
    .lean();

  if (candidates.length === 0) return { compacted: 0 };
  const ids = candidates.map((c) => c._id);
  const res = await operationModel.updateMany(
    { _id: { $in: ids }, status: 'COMPLETED', permanentDeduplication: true },
    { $set: { responsePayload: null, responsePayloadCompacted: true } }
  );
  return { compacted: res?.modifiedCount ?? ids.length };
}

export async function applyAdministrativeReconciliation(
  operationId,
  { expectedStatus, expectedFencingToken, nextStatus, responseStatus, responsePayload, resourceRefs, note },
  context = {}
) {
  if (context.recoveryAuthority !== 'ADMIN_RECONCILIATION') {
    throw new ApiError({
      code: 'RECONCILIATION_AUTHORITY_REQUIRED',
      status: 403,
      messageAr: 'صلاحية التسوية الإدارية الصريحة مطلوبة لتعديل سجل العملية',
      retryable: false
    });
  }
  if (!operationId || !expectedStatus || !Number.isInteger(expectedFencingToken)) {
    throw new ApiError({
      code: 'INVALID_RECONCILIATION_TRANSITION',
      status: 400,
      messageAr: 'بيانات الانتقال الإداري للعملية غير مكتملة',
      retryable: false
    });
  }
  const model = context.operationModel ?? OperationRequest;
  const now = context.now ?? new Date();
  const setFields = {
    status: nextStatus,
    lastProgressAt: now,
    ...(resourceRefs ? { resourceRefs } : {}),
    ...(note ? { errorSnapshot: redactSensitive({ reconciliationNote: note }) } : {})
  };
  if (nextStatus === 'COMPLETED') {
    setFields.completedAt = now;
    setFields.permanentDeduplication = true;
    setFields.expiresAt = null;
    if (responseStatus !== undefined) setFields.responseStatus = responseStatus;
    if (responsePayload !== undefined) setFields.responsePayload = redactSensitive(responsePayload);
  } else if (nextStatus === 'FAILED') {
    setFields.failedAt = now;
    setFields.permanentDeduplication = false;
    setFields.expiresAt = new Date(now.getTime() + DEFAULT_FAILED_RETENTION_MS);
  }

  const updated = await model.findOneAndUpdate(
    { _id: operationId, status: expectedStatus, fencingToken: expectedFencingToken },
    { $set: setFields, $inc: { fencingToken: 1 } },
    { new: true, session: context.session }
  );
  if (!updated) {
    throw new ApiError({
      code: 'OPERATION_OWNERSHIP_LOST',
      status: 409,
      messageAr: 'تغيرت حالة العملية قبل تطبيق التسوية الإدارية',
      retryable: false
    });
  }
  return updated;
}

export async function getOperationResult(filter, context = {}) {
  const model = context.operationModel ?? OperationRequest;
  return model.findOne(filter, null, { session: context.session });
}

export async function releaseOperationKey(operationId, context = {}) {
  const model = context.operationModel ?? OperationRequest;
  const filter = requireOwnershipFilter(operationId, context);
  const result = await model.deleteOne(filter, { session: context.session });
  if (!result || result.deletedCount !== 1) {
    throw new ApiError({
      code: 'OPERATION_OWNERSHIP_LOST',
      status: 409,
      messageAr: 'تعذّر تحرير مفتاح العملية لفقدان ملكية التنفيذ',
      retryable: false
    });
  }
  return result;
}
