import { createHash, randomUUID } from 'node:crypto';
import { ApiError } from '../http/api-error.js';
import { redactSensitive } from '../observability/redact.js';
import { OperationRequest } from './operation-request.model.js';

const MAX_RESERVE_ATTEMPTS = 5;
const DEFAULT_COMPLETED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const isConfirmedFailureProof = (proof) => ['NOT_STARTED', 'TRANSACTION_ABORTED'].includes(proof);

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
  const coordinationSlot = input.coordinationSlot ?? null;
  const occupied = async () => {
    if (!coordinationSlot) return;
    const other = await model.findOne({
      actorId: input.actorId, scope: input.scope, coordinationOpen: true,
      coordinationSlot, key: { $ne: input.key }
    }, null, { session: context.session });
    if (other) throw new ApiError({
      code: 'OPERATION_SLOT_OCCUPIED', status: 409, retryable: false,
      messageAr: 'توجد عملية سابقة على هذا المورد؛ تحقق من نتيجتها قبل تنفيذ عملية جديدة',
      details: { scope: input.scope, key: other.key, status: other.status }
    });
  };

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

        // Expiration is observational only. A live owner may still commit.
        // Never reclaim or mutate the record on a competing HTTP request.
        return { state: 'UNKNOWN_OUTCOME', operation: existing };
      }

      if (existing.status === 'FAILED') {
        const canReclaimFailed =
          (!coordinationSlot || existing.coordinationOpen === true) &&
          input.allowRetryOnFailed === true && isConfirmedFailureProof(existing.failureProof) && existing.errorSnapshot?.retryable === true;
        if (!canReclaimFailed) {
          return { state: isConfirmedFailureProof(existing.failureProof) ? 'FAILED' : 'UNKNOWN_OUTCOME', operation: existing };
        }
        const currentToken = existing.fencingToken ?? 1;
        const reclaimed = await model.findOneAndUpdate(
          {
            _id: existing._id,
            status: 'FAILED',
            failureProof: existing.failureProof,
            'errorSnapshot.retryable': true,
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
              failureProof: null,
              permanentDeduplication: true,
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
        if (latest && latest.requestHash !== input.requestHash) {
          throw new ApiError({ code: 'IDEMPOTENCY_KEY_REUSED', status: 409, messageAr: 'مفتاح العملية مستخدم لطلب مختلف' });
        }
        continue;
      }

      return { state: existing.status, operation: existing };
    }

    if (coordinationSlot) await occupied();
    try {
      const [operation] = await model.create(
        [
          {
            ...filter,
            requestHash: input.requestHash,
            ...(coordinationSlot ? { coordinationSlot, coordinationOpen: true } : {}),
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
      // The unique partial slot index is the authority, including races
      // between separate API processes and browser sessions.
      if (coordinationSlot) await occupied();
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
  const permanentDeduplication = true;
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
        // Compact the response separately; never expire the operation identity.
        expiresAt: null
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
  if (!isConfirmedFailureProof(context.failureProof)) {
    return markOperationUnknownOutcome(operationId, errorSnapshot, context);
  }
  const updated = await model.findOneAndUpdate(
    filter,
    {
      $set: {
        status: 'FAILED',
        permanentDeduplication: true,
        failureProof: context.failureProof,
        errorSnapshot: redactSensitive(errorSnapshot),
        failedAt: now,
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
        failureProof: null,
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
    { _id: { $in: ids }, status: 'COMPLETED', permanentDeduplication: true,
      responsePayloadCompacted: { $ne: true }, replayExpiresAt: { $lte: now } },
    { $set: { responsePayload: null, responsePayloadCompacted: true } }
  );
  return { compacted: res?.modifiedCount ?? 0 };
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
  if (!operationId || expectedStatus !== 'UNKNOWN_OUTCOME' || nextStatus !== 'COMPLETED' ||
      !Number.isInteger(expectedFencingToken) || expectedFencingToken < 1 ||
      context.recoveryEvidenceVerified !== true || context.session?.inTransaction?.() !== true ||
      !Number.isInteger(responseStatus) || responseStatus < 200 || responseStatus >= 300 || responsePayload == null) {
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
    setFields.failureProof = null;
    setFields.responsePayloadCompacted = false;
    setFields.replayExpiresAt = new Date(now.getTime() + DEFAULT_COMPLETED_RETENTION_MS);
    if (responseStatus !== undefined) setFields.responseStatus = responseStatus;
    if (responsePayload !== undefined) setFields.responsePayload = redactSensitive(responsePayload);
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
  // Release is a fenced state transition, never deletion of the original intent.
  return failOperation(operationId, { code: 'OPERATION_RELEASED', retryable: true }, context);
}


// The coordination slot stays open after commit until an authorized client
// acknowledges the definitive outcome. Acknowledgement never deletes identities
// or makes an unknown/processing operation retryable.
export async function acknowledgeOperationOutcome({ actorId, scope, key }, context = {}) {
  if (!actorId || !scope || !key) throw new ApiError({ code: 'INVALID_OPERATION_IDENTITY', status: 400 });
  const model = context.operationModel ?? OperationRequest;
  const identity = { actorId, scope, key };
  const operation = await model.findOne(identity, null, { session: context.session });
  if (!operation) throw new ApiError({ code: 'OPERATION_NOT_FOUND', status: 404, messageAr: 'لم يتم العثور على العملية' });
  const proven = operation.status === 'COMPLETED' ||
    (operation.status === 'FAILED' && isConfirmedFailureProof(operation.failureProof));
  if (!proven) throw new ApiError({ code: 'UNKNOWN_OPERATION_OUTCOME', status: 409, retryable: false, messageAr: 'لا يمكن تحرير عملية غير محسومة' });
  if (operation.coordinationOpen === true) {
    const filter = { ...identity, _id: operation._id, coordinationOpen: true, status: operation.status,
      fencingToken: operation.fencingToken,
      ...(operation.status === 'FAILED' ? { failureProof: operation.failureProof } : {}) };
    const updated = await model.findOneAndUpdate(filter,
      { $set: { coordinationOpen: false, acknowledgedAt: context.now ?? new Date() } },
      { new: true, session: context.session });
    if (!updated) {
      const latest = await model.findOne(identity, null, { session: context.session });
      if (!latest || latest.coordinationOpen === true || latest.status !== operation.status ||
          (latest.status === 'FAILED' && !isConfirmedFailureProof(latest.failureProof))) {
        throw new ApiError({ code: 'OPERATION_OWNERSHIP_LOST', status: 409, retryable: false });
      }
    }
  }
  return { scope, key, status: operation.status, classification: operation.status === 'COMPLETED' ? 'CONFIRMED_COMPLETED' : 'CONFIRMED_ROLLED_BACK' };
}

export async function listOpenOperationIntents(actorIds, context = {}) {
  const model = context.operationModel ?? OperationRequest;
  const actors = Array.isArray(actorIds) ? actorIds.filter(Boolean) : [actorIds].filter(Boolean);
  if (!actors.length) return { entries: [], truncated: false };
  const rows = await model.find({ actorId: { $in: actors }, coordinationOpen: true })
    .select({ _id: 0, scope: 1, key: 1, status: 1, createdAt: 1, completedAt: 1 })
    .sort({ createdAt: 1, _id: 1 }).limit(101).lean();
  return { entries: rows.slice(0, 100), truncated: rows.length > 100 };
}
