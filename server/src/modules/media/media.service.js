import { createHash, createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { getRequestContext } from '../../platform/context/request-context.js';
import { assertOperationOwnershipInTransaction } from '../../platform/idempotency/idempotency.service.js';
import { unlink } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { z } from 'zod';
import { validateService } from '../../platform/http/validate-service.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { ApiError } from '../../platform/http/api-error.js';
import { logger } from '../../platform/observability/logger.js';
import { Product } from '../products/product.models.js';
import { cloudinaryConfig, destroyCloudinaryImage, isCloudinaryReady, uploadCloudinaryImage } from './cloudinary.service.js';
import { MediaAsset } from './media.models.js';

const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_MEDIA_CLEANUP_ATTEMPTS = 8;
const CLEANUP_LEASE_MS = 5 * 60000;
const ALLOWED = [
  { mime: 'image/jpeg', extension: '.jpg', magic: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', extension: '.png', magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  {
    mime: 'image/webp',
    extension: '.webp',
    prefix: [0x52, 0x49, 0x46, 0x46],
    suffix: [0x57, 0x45, 0x42, 0x50],
    suffixAt: 8
  }
];

function detectImage(buffer) {
  for (const type of ALLOWED) {
    const head = type.magic ?? type.prefix;
    if (!head.every((byte, index) => buffer[index] === byte)) continue;
    if (type.suffix && !type.suffix.every((byte, index) => buffer[type.suffixAt + index] === byte))
      continue;
    return type;
  }
  return null;
}

export function mediaConfig(context = {}) {
  return {
    storageDir: resolve(
      context.mediaConfig?.storageDir ?? process.env.MEDIA_STORAGE_DIR ?? './uploads'
    ),
    urlSecret: context.mediaConfig?.urlSecret ?? process.env.MEDIA_URL_SECRET ?? '',
    maxBytes: context.mediaConfig?.maxBytes ?? MAX_BYTES
  };
}

export function prepareMediaUpload(file, input = {}, context = {}, { checkProvider = true } = {}) {
  const config = mediaConfig(context);
  if (!file?.buffer || file.buffer.length === 0)
    throw new ApiError({ code: 'MEDIA_EMPTY_FILE', status: 422, messageAr: 'ملف الصورة فارغ' });
  if (file.buffer.length > config.maxBytes)
    throw new ApiError({
      code: 'MEDIA_TOO_LARGE',
      status: 413,
      messageAr: 'حجم الصورة أكبر من المسموح'
    });
  const detected = detectImage(file.buffer);
  if (!detected)
    throw new ApiError({
      code: 'MEDIA_TYPE_REJECTED',
      status: 422,
      messageAr: 'نوع الملف غير مدعوم (صور فقط)'
    });
  input = validateService(z.object({ purpose: z.literal('PRODUCT_IMAGE').optional(), folder: z.string().regex(/^[a-zA-Z0-9/_-]+$/).max(100).optional() }).strict(), input);
  if (checkProvider && !isCloudinaryReady(context)) throw new ApiError({ code: 'MEDIA_CLOUD_NOT_CONFIGURED', status: 503, messageAr: 'تخزين الصور السحابي غير مُعد' });
  return { detected, input, checksum: createHash('sha256').update(file.buffer).digest('hex') };
}

export async function uploadAsset(file, input = {}, context = {}) {
  const models = context.mediaModels ?? { MediaAsset };
  const prepared = prepareMediaUpload(file, input, context);
  input = prepared.input;
  const ambient = getRequestContext();
  if (context.session || ambient.session) throw new ApiError({ code: 'MEDIA_UPLOAD_TRANSACTION_UNSUPPORTED', status: 409, messageAr: 'رفع الصورة يجب أن يكتمل قبل حفظ المنتج' });
  const operationRequestId = context.operationRequestId ?? ambient.operationRequestId;
  const ownership = context.operationOwnership ?? ambient.operationOwnership;
  if ((operationRequestId || ambient.isProtectedMutation) && (!operationRequestId || !ownership || typeof context.finalizeUpload !== 'function')) {
    throw new ApiError({ code: 'MEDIA_OPERATION_REQUIRED', status: 409, messageAr: 'يجب تسجيل عملية رفع الصورة وتثبيت نتيجتها ذرياً' });
  }
  const now = context.now ?? new Date();
  const uploadToken = randomUUID();
  const folder = (input.folder ?? cloudinaryConfig(context).folder).replace(/^\/+|\/+$/g, '');
  const pending = await runInTransaction(async tx => {
    if (operationRequestId) await assertOperationOwnershipInTransaction(operationRequestId, { ...context, ...ownership, session: tx.session });
    const sequence = await nextSequence('media-asset', { ...context, ...tx });
    const assetNo = 'MED-' + String(sequence).padStart(8, '0');
    const [row] = await models.MediaAsset.create([{
      assetNo, purpose: input.purpose ?? 'PRODUCT_IMAGE',
      mimeType: prepared.detected.mime, sizeBytes: file.buffer.length, checksum: prepared.checksum,
      storageKey: assetNo + prepared.detected.extension,
      uploadedBy: context.actorId, operationRequestId,
      status: 'UPLOADING', provider: 'CLOUDINARY', publicId: folder + '/' + assetNo,
      uploadToken, cleanupStatus: 'PENDING', cleanupNextAttemptAt: new Date(now.getTime() + 15 * 60000)
    }], { session: tx.session });
    return row;
  }, context, context.transactionOptions);
  let remote;
  try {
    remote = await uploadCloudinaryImage(file.buffer, { publicId: pending.assetNo, folder, filenameOverride: pending.assetNo }, context);
    if (remote.publicId !== pending.publicId) {
      throw new ApiError({ code: 'MEDIA_PROVIDER_ID_MISMATCH', status: 502, messageAr: 'معرف الصورة السحابية لا يطابق المعرف المحجوز' });
    }
    return await runInTransaction(async (tx) => {
      if (operationRequestId) await assertOperationOwnershipInTransaction(operationRequestId, { ...context, ...ownership, session: tx.session });
      const asset = await models.MediaAsset.findOneAndUpdate({ _id: pending._id, status: 'UPLOADING', uploadToken }, { $set: { ...remote, status: 'READY', cleanupStatus: 'DONE' }, $unset: { cleanupNextAttemptAt: '', cleanupErrorCode: '' } }, { new: true, session: tx.session });
      if (!asset) throw new ApiError({ code: 'MEDIA_UPLOAD_EXPIRED', status: 409, messageAr: 'انتهت مهلة رفع الصورة، أعد المحاولة' });
      await recordMedia('MEDIA_UPLOADED', asset, { ...context, ...tx, operationRequestId });
      if (context.finalizeUpload) await context.finalizeUpload(asset, tx.session);
      return asset;
    }, context, context.transactionOptions);
  } catch (error) {
    // Never compensate a READY row, including a commit whose acknowledgement was lost.
    // A late successful upload must re-arm cleanup even if an earlier sweep finished.
    // Unknown provider results retain the grace window before cleanup.
    const due = remote ? new Date() : new Date(Math.max(Date.now(), new Date(pending.cleanupNextAttemptAt).getTime()));
    try {
      const marked = await models.MediaAsset.updateOne(
        { _id: pending._id, uploadToken, status: { $in: ['UPLOADING', 'DELETED'] } },
        { $set: { status: 'DELETED', cleanupStatus: 'PENDING', cleanupNextAttemptAt: due,
          // A confirmed late upload is a new cleanup obligation even after
          // the original grace-window sweep reached its attempt limit.
          ...(remote ? { cleanupAttempts: 0 } : {}),
          ...(remote && remote.publicId !== pending.publicId ? { cleanupAlternatePublicId: remote.publicId } : {}) },
          $unset: { cleanupLeaseUntil: '', cleanupOwner: '' },
          $inc: { cleanupFence: 1 } }
      );
      if (marked?.matchedCount === 1 && remote) await processMediaCleanup({ ...context, assetId: pending._id });
    } catch (cleanupError) {
      logger.error('media.upload_compensation_deferred', { assetId: String(pending._id), code: cleanupError?.code ?? 'CLEANUP_FAILED' });
    }
    throw error;
  }
}

async function recordMedia(eventType, asset, context) {
  await writeAudit({ eventType, category: 'BUSINESS', module: 'media', action: eventType, actor: { type: context.actorType ?? 'EMPLOYEE', id: context.actorId }, entity: { type: 'MediaAsset', id: String(asset._id) }, result: 'SUCCESS', severity: 'INFO', metadataSafe: { assetNo: asset.assetNo }, requestId: context.requestId }, context);
}

export async function assertReadyAsset(assetId, context = {}) {
  const models = context.mediaModels ?? { MediaAsset };
  // A real write serializes product attachment against deletion of this same asset.
  const asset = await models.MediaAsset.findOneAndUpdate({ _id: assetId, status: 'READY' }, { $inc: { referenceVersion: 1 } }, { new: true, session: context.session }).lean();
  if (!asset) throw new ApiError({ code: 'ASSET_NOT_READY', status: 409, messageAr: 'الصورة غير موجودة أو غير متاحة للاستخدام' });
  return asset;
}

export function signAssetUrl(assetId, context = {}) {
  const config = mediaConfig(context);
  if (!config.urlSecret)
    throw new ApiError({ code: 'MEDIA_URL_DISABLED', status: 503, messageAr: 'روابط الصور معطلة' });
  const exp = Math.floor(Date.now() / 1000) + 15 * 60;
  const data = `${assetId}.${exp}`;
  const sig = createHmac('sha256', config.urlSecret).update(data).digest('hex');
  return { url: `/media/${assetId}/content?sig=${sig}&exp=${exp}`, exp };
}

export function verifyAssetUrl(assetId, sig, exp, context = {}) {
  const config = mediaConfig(context);
  if (!config.urlSecret || !sig || !exp) return false;
  if (Number(exp) * 1000 <= Date.now()) return false;
  const expected = createHmac('sha256', config.urlSecret).update(`${assetId}.${exp}`).digest();
  const supplied = Buffer.from(String(sig), 'hex');
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

async function markAssetForDeletion(assetId, input, context, unusedOnly) {
  return runInTransaction(async (tx) => {
    const scope = { ...context, ...tx };
    const models = context.mediaModels ?? { MediaAsset };
    const asset = await models.MediaAsset.findOne({ _id: assetId, ...(unusedOnly ? {} : { version: input.expectedVersion }) }).session(tx.session);
    if (!asset || !['READY', 'QUARANTINED'].includes(asset.status)) {
      if (unusedOnly) return null;
      throw new ApiError({ code: 'ASSET_VERSION_CONFLICT', status: 409, messageAr: 'الصورة غير موجودة أو تغيرت' });
    }
    const isReferenced = context.mediaProductsPort?.isReferenced ?? (async (targetId) => (await (context.productModels ?? { Product }).Product.countDocuments({ imageId: targetId }).session(tx.session)) > 0);
    if (await isReferenced(asset._id, scope)) {
      if (unusedOnly) return null;
      throw new ApiError({ code: 'ASSET_IN_USE', status: 409, messageAr: 'الصورة مستخدمة في منتج ولا يمكن حذفها' });
    }
    asset.status = 'DELETED';
    asset.deletedAt = context.now ?? new Date();
    asset.deleteReason = input.reason ?? (unusedOnly ? 'image-replaced' : 'admin-delete');
    asset.cleanupStatus = 'PENDING';
    asset.cleanupAttempts = 0;
    asset.cleanupNextAttemptAt = context.now ?? new Date();
    await asset.save({ session: tx.session });
    await recordMedia(unusedOnly ? 'MEDIA_RELEASED' : 'MEDIA_DELETED', asset, scope);
    return asset;
  }, context, context.transactionOptions);
}

export async function deleteAsset(assetId, input, context = {}) {
  input = validateService(z.object({ expectedVersion: z.number().int().min(0), reason: z.string().trim().max(500).optional() }).strict(), input);
  const asset = await markAssetForDeletion(assetId, input, context, false);
  if (!context.session && !getRequestContext().session) await processMediaCleanup({ ...context, assetId }).catch((error) => logger.warn('media.cleanup-deferred', { code: error?.code ?? 'UNKNOWN' }));
  return asset;
}

export async function releaseUnusedAsset(assetId, context = {}) {
  if (!assetId) return null;
  const asset = await markAssetForDeletion(assetId, {}, context, true);
  if (asset && !context.session && !getRequestContext().session) await processMediaCleanup({ ...context, assetId }).catch((error) => logger.warn('media.cleanup-deferred', { code: error?.code ?? 'UNKNOWN' }));
  return asset;
}

// A cleanup result is meaningful only if the exact unexpired claim still owns
// the database row. Provider deletes are idempotent; database failures are not success.
function cleanupClock(context) { return context.now ?? new Date(); }

function cleanupOwnership(asset, owner, context) {
  return {
    _id: asset._id, status: 'DELETED', cleanupStatus: 'PENDING',
    cleanupOwner: owner, cleanupFence: asset.cleanupFence,
    cleanupLeaseUntil: { $gt: cleanupClock(context) }
  };
}

function cleanupWriteConfirmed(result) {
  return result?.acknowledged !== false && result?.matchedCount === 1 && result?.modifiedCount === 1;
}

export async function processMediaCleanup(context = {}) {
  if (context.session || getRequestContext().session) throw new Error('Media cleanup must run after commit');
  const model = context.mediaModels?.MediaAsset ?? MediaAsset;
  const result = { processed: 0, failed: 0, exhausted: 0, ownershipLost: 0 };
  for (let index = 0; index < (context.assetId ? 1 : 10); index += 1) {
    if (context.signal?.aborted) break;
    context.jobLease?.assertOwned();
    const now = cleanupClock(context);
    const eligible = {
      ...(context.assetId ? { _id: context.assetId } : {}),
      status: { $in: ['DELETED', 'UPLOADING'] },
      cleanupStatus: 'PENDING', cleanupNextAttemptAt: { $lte: now },
      $or: [{ cleanupLeaseUntil: null }, { cleanupLeaseUntil: { $lte: now } }]
    };
    // A crashed final attempt is terminalized without another remote call.
    const exhausted = await model.findOneAndUpdate({
      ...eligible, cleanupAttempts: { $gte: MAX_MEDIA_CLEANUP_ATTEMPTS }
    }, {
      $set: { status: 'DELETED', cleanupStatus: 'FAILED', cleanupErrorCode: 'CLEANUP_ATTEMPTS_EXHAUSTED' },
      $unset: { cleanupLeaseUntil: '', cleanupOwner: '', cleanupNextAttemptAt: '' }
    }, { new: true, sort: { cleanupNextAttemptAt: 1, _id: 1 } });
    if (exhausted) {
      result.exhausted += 1;
      result.failed += 1;
      logger.error('media.cleanup_exhausted', { assetId: String(exhausted._id), attempts: exhausted.cleanupAttempts });
      continue;
    }
    const owner = randomUUID();
    const asset = await model.findOneAndUpdate({
      ...eligible,
      $and: [{ $or: [{ cleanupAttempts: { $lt: MAX_MEDIA_CLEANUP_ATTEMPTS } }, { cleanupAttempts: { $exists: false } }] }]
    }, {
      $set: { status: 'DELETED', cleanupOwner: owner, cleanupLeaseUntil: new Date(now.getTime() + CLEANUP_LEASE_MS) },
      $inc: { cleanupAttempts: 1, cleanupFence: 1 }
    }, { new: true, sort: { cleanupNextAttemptAt: 1, _id: 1 } });
    if (!asset) break;
    if (asset.cleanupOwner !== owner || !Number.isSafeInteger(asset.cleanupFence) || !Number.isSafeInteger(asset.cleanupAttempts) || asset.cleanupAttempts < 1 || asset.cleanupAttempts > MAX_MEDIA_CLEANUP_ATTEMPTS) {
      result.ownershipLost += 1;
      result.failed += 1;
      logger.error('media.cleanup_invalid_claim', { assetId: String(asset._id) });
      continue;
    }
    const owned = () => cleanupOwnership(asset, owner, context);
    const assertOwned = async () => {
      context.jobLease?.assertOwned();
      // Refresh the lease via a fenced write before each provider operation.
      const renewed = await model.updateOne(owned(), {
        $set: { cleanupLeaseUntil: new Date(cleanupClock(context).getTime() + CLEANUP_LEASE_MS) }
      });
      if (renewed?.acknowledged === false || renewed?.matchedCount !== 1) {
        throw Object.assign(new Error('Media cleanup ownership lost'), { code: 'CLEANUP_OWNERSHIP_LOST' });
      }
    };
    let failure = null;
    try {
      if (asset.provider === 'CLOUDINARY') {
        const targets = [...new Set([asset.publicId, asset.cleanupAlternatePublicId].filter(Boolean))];
        if (!targets.length) throw Object.assign(new Error('Missing remote public ID'), { code: 'CLEANUP_PUBLIC_ID_MISSING' });
        for (const target of targets) {
          await assertOwned();
          const remote = await destroyCloudinaryImage(target, context);
          if (!['ok', 'not found'].includes(remote?.result)) throw Object.assign(new Error('Remote cleanup unconfirmed'), { code: 'REMOTE_CLEANUP_UNCONFIRMED' });
        }
      } else if (asset.provider === 'LOCAL' && asset.storageKey) {
        await assertOwned();
        const directory = mediaConfig(context).storageDir, target = resolve(directory, asset.storageKey), offset = relative(directory, target);
        if (!offset || offset.startsWith('..') || isAbsolute(offset)) throw Object.assign(new Error('Media path outside storage'), { code: 'MEDIA_PATH_OUTSIDE_STORAGE' });
        await unlink(target).catch(error => { if (error.code !== 'ENOENT') throw error; });
      } else {
        throw Object.assign(new Error('Missing cleanup coordinates'), { code: 'CLEANUP_TARGET_MISSING' });
      }
    } catch (error) { failure = error; }
    if (failure?.code === 'CLEANUP_OWNERSHIP_LOST' || failure?.code === 'JOB_LEASE_LOST') {
      result.failed += 1;
      result.ownershipLost += 1;
      continue;
    }
    const terminal = Boolean(failure && (asset.cleanupAttempts >= MAX_MEDIA_CLEANUP_ATTEMPTS ||
      ['CLEANUP_PUBLIC_ID_MISSING', 'CLEANUP_TARGET_MISSING', 'MEDIA_PATH_OUTSIDE_STORAGE'].includes(failure.code)));
    const delay = Math.min(24 * 60, 2 ** asset.cleanupAttempts) * 60000;
    const update = failure
      ? {
          $set: { cleanupStatus: terminal ? 'FAILED' : 'PENDING', cleanupErrorCode: failure.code ?? 'CLEANUP_FAILED',
            ...(!terminal ? { cleanupNextAttemptAt: new Date(cleanupClock(context).getTime() + delay) } : {}) },
          $unset: { cleanupLeaseUntil: '', cleanupOwner: '', ...(terminal ? { cleanupNextAttemptAt: '' } : {}) }
        }
      : { $set: { cleanupStatus: 'DONE' }, $unset: { cleanupLeaseUntil: '', cleanupOwner: '', cleanupErrorCode: '', cleanupNextAttemptAt: '' } };
    try {
      context.jobLease?.assertOwned();
      const persisted = await model.updateOne(owned(), update);
      if (!cleanupWriteConfirmed(persisted)) {
        result.failed += 1;
        result.ownershipLost += 1;
        logger.warn('media.cleanup_state_not_confirmed', { assetId: String(asset._id) });
        continue;
      }
      if (failure) {
        result.failed += 1;
        if (terminal) {
          result.exhausted += 1;
          logger.error('media.cleanup_exhausted', { assetId: String(asset._id), code: failure.code ?? 'CLEANUP_FAILED', attempts: asset.cleanupAttempts });
        }
      } else result.processed += 1;
    } catch (error) {
      // Leave the durable lease to expire and retry; never claim success on an unknown write.
      result.failed += 1;
      logger.error('media.cleanup_state_write_failed', { assetId: String(asset._id), code: error?.code ?? 'CLEANUP_FAILED' });
    }
  }
  return result;
}
