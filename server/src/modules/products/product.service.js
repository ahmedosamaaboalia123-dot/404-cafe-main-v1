import { compare, toDecimal128, toApiString } from '../../platform/database/decimal.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { ApiError } from '../../platform/http/api-error.js';
import { normalizeName } from '../../shared/utils/normalize-name.js';
import { RawMaterial, MeasurementUnit } from '../inventory/inventory.models.js';
import { lockMaterialSupplierAndUnits } from '../inventory/inventory.public-service.js';
import { hasOrderHistoryForProduct } from '../orders/order.public-service.js';
import { bumpMaterializedCatalogEpoch } from './catalog.queries.js';
import { calculateExpectedProductCost } from './product-cost.service.js';
import {
  ADDON_SCOPES,
  DEFAULT_SIMPLE_TYPE_NAME,
  PRODUCT_ARCHETYPES,
  PRODUCT_STATUSES
} from './product.constants.js';
import { validateRecipeIngredients } from './recipe.service.js';
import {
  Product,
  ProductAddon,
  ProductCategory,
  ProductRecipe,
  ProductSize,
  ProductType
} from './product.models.js';

const defaults = {
  Product,
  ProductAddon,
  ProductCategory,
  ProductRecipe,
  ProductSize,
  ProductType,
  RawMaterial,
  MeasurementUnit
};
const conflict = (code, messageAr) => new ApiError({ code, status: 409, messageAr });

/**
 * PRD-C14: Forensic financial & operational audit trail helper for price changes and deletions.
 */
async function recordProductAudit(entry, context = {}, tx = {}) {
  const recorder = context.auditPort?.record ?? context.auditPort?.log;
  if (typeof recorder === 'function') {
    await recorder(
      {
        module: 'PRODUCTS',
        actorId: context.actorId ?? null,
        timestamp: new Date(),
        ...entry
      },
      { ...context, ...tx }
    );
  } else if (!context.productModels || context.auditModel) {
    await writeAudit(
      {
        eventType: entry.action || 'PRODUCT_UPDATED',
        category: entry.action?.includes('PRICE') ? 'FINANCIAL' : 'OPERATIONAL',
        module: 'products',
        action: entry.action || 'UPDATED',
        actor: { type: context.actorType ?? 'EMPLOYEE', id: context.actorId },
        entity: {
          type: entry.entityType || 'Product',
          id: entry.entityId || (Array.isArray(entry.entityIds) ? entry.entityIds[0] : 'bulk')
        },
        result: 'SUCCESS',
        severity: entry.severity || 'INFO',
        metadataSafe: {
          ...(entry.before ? { before: entry.before } : {}),
          ...(entry.after ? { after: entry.after } : {}),
          ...(entry.changes ? { changes: entry.changes } : {}),
          ...(entry.name ? { name: entry.name } : {})
        },
        requestId: context.requestId
      },
      { ...context, ...tx }
    );
  }
}

/**
 * PRD-S03 & PRD-C13: Transactional outbox emitter + realtime socket room broadcaster for product domain events.
 */
export async function emitProductOutboxEvent(eventName, payload, context = {}, tx = {}) {
  // PRD-S04: Bump O(1) Materialized Catalog Epoch and clear L1 Memory Cache on every catalog mutation
  const catalogEpoch = bumpMaterializedCatalogEpoch();
  const eventRecord = {
    eventName,
    module: 'PRODUCTS',
    catalogEpoch,
    payload,
    actorId: context.actorId ?? null,
    occurredAt: new Date()
  };
  const emitter = context.outboxPort?.enqueue ?? context.outboxPort?.publish;
  if (typeof emitter === 'function') {
    await emitter(eventRecord, { ...context, ...tx });
  } else if ((!context.productModels || context.outboxModel) && typeof enqueueDomainEvent === 'function') {
    const aggId = String(
      payload?.productId ?? payload?.sizeId ?? payload?.addonId ?? payload?.categoryId ?? 'catalog'
    );
    const outboxSeq = !context.productModels
      ? await nextSequence(`outbox:ProductCatalog:${aggId}`, { ...context, ...tx })
      : Number(payload?.version ?? 1);
    await enqueueDomainEvent(
      {
        aggregateType: 'ProductCatalog',
        aggregateId: aggId,
        eventType: eventName,
        payload,
        sequence: outboxSeq
      },
      { ...context, ...tx, requireTransaction: false }
    );
  }
  // Transactional catalog mutations already publish through the outbox after commit.
  // Do not emit a second, uncommitted notification inside a retried callback.
  const realtimeEmitter = context.realtime?.emit ?? context.io?.emit;
  if (!(tx.session ?? context.session) && typeof realtimeEmitter === 'function') {
    realtimeEmitter.call(context.realtime ?? context.io, eventName, eventRecord);
  }
}

async function activeCategory(id, models, session) {
  const value = await models.ProductCategory.findOne({
    _id: id,
    isActive: true,
    isDeleted: { $ne: true }
  }).session(session);
  if (!value)
    throw new ApiError({
      code: 'CATEGORY_NOT_ACTIVE',
      status: 422,
      messageAr: 'القسم غير موجود أو متوقف'
    });
  return value;
}
async function activeProduct(id, models, session) {
  const value = await models.Product.findOne({
    _id: id,
    status: PRODUCT_STATUSES.ACTIVE,
    isDeleted: { $ne: true }
  }).session(session);
  if (!value)
    throw new ApiError({
      code: 'PRODUCT_NOT_ACTIVE',
      status: 422,
      messageAr: 'المنتج غير موجود أو متوقف'
    });
  return value;
}
export async function createCategory(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const [value] = await models.ProductCategory.create(
        [{ ...input, normalizedName: normalizeName(input.name), createdBy: context.actorId }],
        { session: tx.session }
      );
      await emitProductOutboxEvent(
        'products.category.created',
        { categoryId: String(value._id), name: value.name },
        context,
        tx
      );
      return value;
    },
    context,
    context.transactionOptions
  );
}
const normalizeOptionalCode = (v) => {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const trimmed = String(v).trim();
  return trimmed ? trimmed : null;
};

async function assertLinkedMaterialActive(materialId, models, session) {
  if (!materialId || typeof models.RawMaterial?.findById !== 'function') return;
  const mat = await models.RawMaterial.findById(materialId).session(session);
  if (!mat) {
    throw new ApiError({
      code: 'INVALID_LINKED_MATERIAL',
      status: 422,
      messageAr: 'المادة الخام المرتبطة غير موجودة'
    });
  }
  if (mat.deletedAt || mat.isArchived === true || mat.status === 'ARCHIVED') {
    throw new ApiError({
      code: 'MATERIAL_ARCHIVED',
      status: 409,
      messageAr: `لا يمكن ربط المنتج بمادة خام مؤرشفة (${mat.name})`
    });
  }
}

export async function updateCategory(id, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const value = await models.ProductCategory.findOne({
        _id: id,
        version: input.expectedVersion,
        isDeleted: { $ne: true }
      }).session(tx.session);
      if (!value) throw conflict('CATEGORY_VERSION_CONFLICT', 'القسم غير موجود أو تم تعديله');
      for (const key of ['name', 'description', 'isActive', 'sortOrder'])
        if (input[key] !== undefined) value[key] = input[key];
      if (input.name) value.normalizedName = normalizeName(input.name);
      value.updatedBy = context.actorId;
      await value.save({ session: tx.session });
      await emitProductOutboxEvent(
        'products.category.updated',
        { categoryId: String(value._id), version: value.version ?? 0 },
        context,
        tx
      );
      return value;
    },
    context,
    context.transactionOptions
  );
}
export async function createProduct(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      await activeCategory(input.categoryId, models, tx.session);
      // PRD-D04: Compound unique name check per category
      const normalizedName = normalizeName(input.name);
      const existingProduct = await models.Product.findOne({
        categoryId: input.categoryId,
        normalizedName,
        isDeleted: { $ne: true }
      }).session(tx.session);
      if (existingProduct) {
        throw new ApiError({
          code: 'DUPLICATE_PRODUCT_NAME_IN_CATEGORY',
          status: 422,
          messageAr: 'يوجد منتج آخر بنفس الاسم في هذا القسم'
        });
      }
      if (input.linkedMaterialId) {
        await assertLinkedMaterialActive(input.linkedMaterialId, models, tx.session);
      }
      const imageUrl = input.imageId ? await resolveImageUrl(input.imageId, context, tx) : null;
      const [value] = await models.Product.create(
        [
          {
            archetype: PRODUCT_ARCHETYPES.VARIANT_MATRIX,
            ...input,
            sku: normalizeOptionalCode(input.sku) ?? null,
            barcode: normalizeOptionalCode(input.barcode) ?? null,
            linkedMaterialId: input.linkedMaterialId ?? null,
            retailQuantitySmall: toDecimal128(input.retailQuantitySmall ?? '1'),
            imageUrl,
            normalizedName,
            createdBy: context.actorId
          }
        ],
        { session: tx.session }
      );
      bumpMaterializedCatalogEpoch();
      await emitProductOutboxEvent(
        'products.product.created',
        { productId: String(value._id), name: value.name, archetype: value.archetype },
        context,
        tx
      );
      return value;
    },
    context,
    context.transactionOptions
  );
}
async function resolveImageUrl(imageId, context, tx) {
  if (!context.mediaPort?.assertReady) return null;
  const asset = await context.mediaPort.assertReady(imageId, { ...context, ...tx });
  return asset?.secureUrl ?? null;
}
export async function updateProduct(id, input, context = {}) {
  let previousImageId = null;
  let mediaToRelease = null;
  const value = await runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      if (input.categoryId) await activeCategory(input.categoryId, models, tx.session);
      let nextImageUrl;
      if (input.imageId === null) nextImageUrl = null;
      else if (input.imageId) nextImageUrl = await resolveImageUrl(input.imageId, context, tx);
      if (input.linkedMaterialId) {
        await assertLinkedMaterialActive(input.linkedMaterialId, models, tx.session);
      }
      const value = await models.Product.findOne({
        _id: id,
        version: input.expectedVersion,
        isDeleted: { $ne: true }
      }).session(tx.session);
      if (!value) throw conflict('PRODUCT_VERSION_CONFLICT', 'المنتج غير موجود أو تم تعديله');
      previousImageId = value.imageId ? String(value.imageId) : null;
      for (const key of [
        'name',
        'description',
        'archetype',
        'linkedMaterialId',
        'imageId',
        'categoryId',
        'isVisibleInMenu',
        'isTemporarilyUnavailable',
        'unavailableReason',
        'status'
      ])
        if (input[key] !== undefined) value[key] = input[key];
      if (input.sku !== undefined) value.sku = normalizeOptionalCode(input.sku);
      if (input.barcode !== undefined) value.barcode = normalizeOptionalCode(input.barcode);
      if (input.isTemporarilyUnavailable === true) {
        value.unavailableSince = new Date();
        value.unavailableBy = context.actorId ?? null;
        if (!value.unavailableReason) value.unavailableReason = input.unavailableReason ?? 'نفاد مؤقت (86)';
      } else if (input.isTemporarilyUnavailable === false) {
        value.unavailableSince = null;
        value.unavailableBy = null;
        value.unavailableReason = null;
      }
      // PRD-D04: Compound unique name check per category on update
      if (input.name !== undefined || input.categoryId !== undefined) {
        const targetCategoryId = input.categoryId ?? value.categoryId;
        const targetNormalizedName = input.name ? normalizeName(input.name) : value.normalizedName;
        const duplicate = await models.Product.findOne({
          _id: { $ne: id },
          categoryId: targetCategoryId,
          normalizedName: targetNormalizedName,
          isDeleted: { $ne: true }
        }).session(tx.session);
        if (duplicate) {
          throw new ApiError({
            code: 'DUPLICATE_PRODUCT_NAME_IN_CATEGORY',
            status: 422,
            messageAr: 'يوجد منتج آخر بنفس الاسم في هذا القسم'
          });
        }
      }
      if (input.retailQuantitySmall !== undefined) {
        value.retailQuantitySmall = toDecimal128(input.retailQuantitySmall);
      }
      if (input.imageId !== undefined) value.imageUrl = nextImageUrl ?? null;
      if (input.name) value.normalizedName = normalizeName(input.name);
      value.catalogVersion += 1;
      value.updatedBy = context.actorId;
      await value.save({ session: tx.session });
      bumpMaterializedCatalogEpoch();
      const nextImageId = value.imageId ? String(value.imageId) : null;
      // PRD-S15: Defer cloud media release to post-commit phase
      if (previousImageId && previousImageId !== nextImageId) {
        mediaToRelease = previousImageId;
      }
      await emitProductOutboxEvent(
        'products.product.updated',
        { productId: String(value._id), version: value.version ?? 0 },
        context,
        tx
      );
      return value;
    },
    context,
    context.transactionOptions
  );

  // PRD-S15: Post-Commit Media Dispatcher
  if (mediaToRelease && context.mediaPort?.releaseUnused) {
    try {
      await context.mediaPort.releaseUnused(mediaToRelease, context);
    } catch {
      // non-blocking post-commit cleanup
    }
  }

  return value;
}

/**
 * PRP-F10 & PRD-F13: Instant 86'd / Temporary Out-of-Stock toggle for POS, KDS, and Public Menu.
 */
export async function toggleProductAvailability(id, input = {}, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const query = models.Product.findById(id);
      const product =
        typeof query?.session === 'function' ? await query.session(tx.session) : await query;
      if (!product || product.isDeleted) {
        throw new ApiError({
          code: 'PRODUCT_NOT_FOUND',
          status: 404,
          messageAr: 'المنتج غير موجود'
        });
      }
      const nextUnavailable =
        input.isTemporarilyUnavailable !== undefined
          ? Boolean(input.isTemporarilyUnavailable)
          : !Boolean(product.isTemporarilyUnavailable);
      const now = new Date();
      product.isTemporarilyUnavailable = nextUnavailable;
      product.unavailableReason = nextUnavailable
        ? input.reason ?? 'نفاد مؤقت بالبار (86)'
        : null;
      product.unavailableSince = nextUnavailable ? now : null;
      product.unavailableBy = nextUnavailable ? context.actorId ?? null : null;
      product.catalogVersion = (product.catalogVersion ?? 1) + 1;
      product.updatedBy = context.actorId ?? null;
      if (typeof product.save === 'function') {
        await product.save({ session: tx.session });
      }
      await emitProductOutboxEvent(
        'products.availability.toggled',
        {
          productId: String(product._id),
          name: product.name,
          isTemporarilyUnavailable: nextUnavailable,
          unavailableReason: product.unavailableReason,
          version: product.version ?? 0
        },
        context,
        tx
      );
      return product;
    },
    context,
    context.transactionOptions
  );
}

/**
 * PRD-U13: Atomic bulk operation for multi-selected products (status, visibility, 86'd availability, category, or soft-delete).
 */
export async function bulkUpdateProducts(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const uniqueIds = [...new Set((input.productIds ?? []).map(String))];
      if (!uniqueIds.length) {
        return { updatedCount: 0, productIds: [] };
      }
      if (input.categoryId) {
        await activeCategory(input.categoryId, models, tx.session);
      }
      const now = new Date();
      const $set = { updatedBy: context.actorId ?? null };
      if (input.status !== undefined) $set.status = input.status;
      if (input.isVisibleInMenu !== undefined) $set.isVisibleInMenu = input.isVisibleInMenu;
      if (input.isTemporarilyUnavailable !== undefined) {
        $set.isTemporarilyUnavailable = input.isTemporarilyUnavailable;
        $set.unavailableReason = input.isTemporarilyUnavailable
          ? input.unavailableReason ?? 'نفاد مؤقت بالبار (86)'
          : null;
        $set.unavailableSince = input.isTemporarilyUnavailable ? now : null;
        $set.unavailableBy = input.isTemporarilyUnavailable ? context.actorId ?? null : null;
      }
      if (input.categoryId !== undefined) $set.categoryId = input.categoryId;
      if (input.isDeleted === true) {
        $set.isDeleted = true;
        $set.deletedAt = now;
        $set.deletedBy = context.actorId ?? null;
        $set.status = PRODUCT_STATUSES.INACTIVE;
        $set.isVisibleInMenu = false;
      }
      if (typeof models.Product.updateMany === 'function') {
        await models.Product.updateMany(
          { _id: { $in: uniqueIds }, isDeleted: { $ne: true } },
          { $set, $inc: { catalogVersion: 1 } },
          { session: tx.session }
        );
      }
      // Cascade soft-delete to children when bulk-deleting products
      if (input.isDeleted === true) {
        const childPatch = {
          $set: {
            isActive: false,
            isDeleted: true,
            deletedAt: now,
            deletedBy: context.actorId ?? null
          }
        };
        if (typeof models.ProductSize?.find === 'function' && typeof models.ProductRecipe?.updateMany === 'function') {
          const bulkSizes = await models.ProductSize.find(
            { productId: { $in: uniqueIds } },
            { _id: 1 }
          ).session(tx.session);
          const bulkSizeIds = (bulkSizes || []).map((s) => s._id);
          if (bulkSizeIds.length) {
            await models.ProductRecipe.updateMany(
              { productSizeId: { $in: bulkSizeIds } },
              childPatch,
              { session: tx.session }
            );
          }
        }
        if (typeof models.ProductSize?.updateMany === 'function') {
          await models.ProductSize.updateMany({ productId: { $in: uniqueIds } }, childPatch, {
            session: tx.session
          });
        }
        if (typeof models.ProductType?.updateMany === 'function') {
          await models.ProductType.updateMany({ productId: { $in: uniqueIds } }, childPatch, {
            session: tx.session
          });
        }
        if (typeof models.ProductAddon?.updateMany === 'function') {
          await models.ProductAddon.updateMany({ productId: { $in: uniqueIds } }, childPatch, {
            session: tx.session
          });
        }
      }
      await recordProductAudit(
        {
          action: 'PRODUCTS_BULK_UPDATED',
          severity: input.isDeleted ? 'WARN' : 'INFO',
          entityType: 'Product',
          entityIds: uniqueIds,
          changes: $set
        },
        context,
        tx
      );
      await emitProductOutboxEvent(
        'products.bulk.updated',
        { productIds: uniqueIds, changes: $set },
        context,
        tx
      );
      return { updatedCount: uniqueIds.length, productIds: uniqueIds };
    },
    context,
    context.transactionOptions
  );
}

async function resolveAllowedMaterials(ids, models, session, context = {}) {
  const unique = [...new Set((ids ?? []).map(String))];
  if (unique.length !== (ids ?? []).length)
    throw new ApiError({
      code: 'DUPLICATE_ALLOWED_MATERIAL',
      status: 422,
      messageAr: 'لا يمكن تكرار المادة الخام'
    });
  if (!unique.length) return [];
  const materials = context.inventoryPort?.findMaterialsByIds
    ? await context.inventoryPort.findMaterialsByIds(unique, { ...context, session })
    : await models.RawMaterial.find({ _id: { $in: unique } }).session(session);
  if (materials.length !== unique.length)
    throw new ApiError({
      code: 'INVALID_ALLOWED_MATERIAL',
      status: 422,
      messageAr: 'إحدى المواد غير موجودة أو متوقفة'
    });
  const archived = materials.find(
    (m) => m.deletedAt || m.isArchived === true || m.status === 'ARCHIVED'
  );
  if (archived) {
    throw new ApiError({
      code: 'MATERIAL_ARCHIVED',
      status: 409,
      messageAr: `لا يمكن استخدام المادة الخام المؤرشفة (${archived.name})`
    });
  }
  return unique;
}
export async function addProductType(productId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      await activeProduct(productId, models, tx.session);
      const ids = await resolveAllowedMaterials(
        input.allowedMaterialIds,
        models,
        tx.session,
        context
      );
      const [value] = await models.ProductType.create(
        [
          {
            name: input.name,
            sortOrder: input.sortOrder,
            productId,
            allowedMaterialIds: ids,
            normalizedName: normalizeName(input.name)
          }
        ],
        { session: tx.session }
      );
      if (typeof models.Product?.updateOne === 'function') {
        await models.Product.updateOne(
          { _id: productId },
          { $inc: { catalogVersion: 1 } },
          { session: tx.session }
        );
      }
      bumpMaterializedCatalogEpoch();
      return value;
    },
    context,
    context.transactionOptions
  );
}
export async function updateProductType(productId, typeId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const value = await models.ProductType.findOne({
        _id: typeId,
        productId,
        version: input.expectedVersion,
        isDeleted: { $ne: true }
      }).session(tx.session);
      if (!value) throw conflict('TYPE_VERSION_CONFLICT', 'النوع غير موجود أو تم تعديله');
      if (input.allowedMaterialIds !== undefined)
        value.allowedMaterialIds = await resolveAllowedMaterials(
          input.allowedMaterialIds,
          models,
          tx.session,
          context
        );
      for (const key of ['name', 'isActive', 'sortOrder'])
        if (input[key] !== undefined) value[key] = input[key];
      if (input.name) value.normalizedName = normalizeName(input.name);
      value.updatedBy = context.actorId;
      await value.save({ session: tx.session });
      if (typeof models.Product?.updateOne === 'function') {
        await models.Product.updateOne(
          { _id: productId },
          { $inc: { catalogVersion: 1 } },
          { session: tx.session }
        );
      }
      bumpMaterializedCatalogEpoch();
      return value;
    },
    context,
    context.transactionOptions
  );
}
export async function deleteProductType(productId, typeId, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const type = await models.ProductType.findOne({
        _id: typeId,
        productId,
        isDeleted: { $ne: true }
      }).session(tx.session);
      if (!type)
        throw new ApiError({
          code: 'TYPE_NOT_FOUND',
          status: 404,
          messageAr: 'النوع غير موجود'
        });
      const sizeIds = await models.ProductSize.find(
        { typeId, isDeleted: { $ne: true } },
        { _id: 1 }
      ).session(tx.session);
      const now = new Date();
      const softDeletePatch = {
        $set: {
          isActive: false,
          isDeleted: true,
          deletedAt: now,
          deletedBy: context.actorId ?? null
        }
      };
      if (typeof models.ProductSize.updateMany === 'function') {
        await models.ProductSize.updateMany({ typeId }, softDeletePatch, { session: tx.session });
      } else if (typeof models.ProductSize.deleteMany === 'function') {
        await models.ProductSize.deleteMany({ typeId }, { session: tx.session });
      }
      const rawSizeIds = sizeIds.map((s) => s._id);
      if (rawSizeIds.length && typeof models.ProductRecipe?.updateMany === 'function') {
        await models.ProductRecipe.updateMany(
          { productSizeId: { $in: rawSizeIds } },
          softDeletePatch,
          { session: tx.session }
        );
      }
      if (typeof type.save === 'function') {
        type.isActive = false;
        type.isDeleted = true;
        type.deletedAt = now;
        type.deletedBy = context.actorId ?? null;
        await type.save({ session: tx.session });
      } else if (typeof models.ProductType.updateOne === 'function') {
        await models.ProductType.updateOne({ _id: typeId }, softDeletePatch, {
          session: tx.session
        });
      } else if (typeof models.ProductType.deleteOne === 'function') {
        await models.ProductType.deleteOne({ _id: typeId }, { session: tx.session });
      }
      if (typeof models.Product?.updateOne === 'function') {
        await models.Product.updateOne(
          { _id: productId },
          { $inc: { catalogVersion: 1 } },
          { session: tx.session }
        );
      }
      bumpMaterializedCatalogEpoch();
      return { id: String(typeId), deletedSizes: sizeIds.length, softDeleted: true };
    },
    context,
    context.transactionOptions
  );
}
export async function addProductSize(productId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      await activeProduct(productId, models, tx.session);
      let type = null;
      if (input.typeId) {
        type = await models.ProductType.findOne({
          _id: input.typeId,
          productId,
          isActive: true,
          isDeleted: { $ne: true }
        }).session(tx.session);
        if (!type)
          throw new ApiError({
            code: 'TYPE_PRODUCT_MISMATCH',
            status: 422,
            messageAr: 'النوع لا يتبع المنتج'
          });
      } else {
        // PRD-F02: Auto-resolve or create default type for SIMPLE / RETAIL products without requiring manual dummy type creation
        type = await models.ProductType.findOne({
          productId,
          isActive: true,
          isDeleted: { $ne: true }
        }).session(tx.session);
        if (!type && typeof models.ProductType.create === 'function') {
          [type] = await models.ProductType.create(
            [
              {
                productId,
                name: DEFAULT_SIMPLE_TYPE_NAME,
                normalizedName: normalizeName(DEFAULT_SIMPLE_TYPE_NAME),
                allowedMaterialIds: [],
                isActive: true,
                sortOrder: 0
              }
            ],
            { session: tx.session }
          );
        }
      }
      const { ingredients, ...sizeInput } = input;
      if (sizeInput.linkedMaterialId) {
        await assertLinkedMaterialActive(sizeInput.linkedMaterialId, models, tx.session);
      }
      const [value] = await models.ProductSize.create(
        [
          {
            ...sizeInput,
            sku: normalizeOptionalCode(sizeInput.sku) ?? null,
            barcode: normalizeOptionalCode(sizeInput.barcode) ?? null,
            linkedMaterialId: sizeInput.linkedMaterialId ?? null,
            retailQuantitySmall: toDecimal128(sizeInput.retailQuantitySmall ?? '1'),
            typeId: type?._id ?? input.typeId ?? null,
            productId,
            normalizedName: normalizeName(input.name),
            sellingPrice: toDecimal128(input.sellingPrice)
          }
        ],
        { session: tx.session }
      );
      let recipe = null;
      if (ingredients?.length) {
        const validated = await validateRecipeIngredients(ingredients, {
          ...context,
          ...tx,
          productModels: models
        });
        if (
          type?.allowedMaterialIds?.length &&
          validated.some(
            ({ material }) => !type.allowedMaterialIds.map(String).includes(String(material._id))
          )
        )
          throw new ApiError({
            code: 'MATERIAL_NOT_ALLOWED_FOR_TYPE',
            status: 422,
            messageAr: 'مادة الوصفة غير مسموحة لهذا النوع'
          });
        [recipe] = await models.ProductRecipe.create(
          [
            {
              productSizeId: value._id,
              ingredients: validated.map((v) => v.ingredient),
              updatedBy: context.actorId
            }
          ],
          { session: tx.session }
        );
        await (
          context.inventoryPort?.lockMaterialSupplierAndUnits ?? lockMaterialSupplierAndUnits
        )(
          validated.map((v) => v.material._id),
          'RECIPE_USE',
          { ...context, ...tx, inventoryModels: { RawMaterial: models.RawMaterial } }
        );
      }
      await emitProductOutboxEvent(
        'products.size.created',
        {
          sizeId: String(value._id),
          productId: String(productId),
          sellingPrice: toApiString(value.sellingPrice)
        },
        context,
        tx
      );
      if (typeof models.Product?.updateOne === 'function') {
        await models.Product.updateOne(
          { _id: productId },
          { $inc: { catalogVersion: 1 } },
          { session: tx.session }
        );
      }
      bumpMaterializedCatalogEpoch();
      return { size: value, recipe };
    },
    context,
    context.transactionOptions
  );
}

/**
 * PRD-C20: Encapsulates product size creation together with cost calculation in service layer.
 */
export async function addProductSizeWithCost(productId, input, context = {}) {
  const result = await addProductSize(productId, input, context);
  let costPreview = null;
  if (typeof calculateExpectedProductCost === 'function') {
    try {
      costPreview = await calculateExpectedProductCost(result.size._id, [], context);
    } catch {
      costPreview = null;
    }
  }
  return { ...result, costPreview };
}
export async function updateProductSize(sizeId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const value = await models.ProductSize.findOne({
        _id: sizeId,
        version: input.expectedVersion,
        isDeleted: { $ne: true }
      }).session(tx.session);
      if (!value) throw conflict('SIZE_VERSION_CONFLICT', 'الحجم غير موجود أو تم تعديله');
      if (input.linkedMaterialId) {
        await assertLinkedMaterialActive(input.linkedMaterialId, models, tx.session);
      }
      if (input.typeId !== undefined && String(input.typeId) !== String(value.typeId)) {
        const type = await models.ProductType.findOne({
          _id: input.typeId,
          productId: value.productId,
          isActive: true,
          isDeleted: { $ne: true }
        }).session(tx.session);
        if (!type)
          throw new ApiError({
            code: 'TYPE_PRODUCT_MISMATCH',
            status: 422,
            messageAr: 'النوع لا يتبع المنتج'
          });
      }
      const previousPrice = value.sellingPrice !== undefined ? toApiString(value.sellingPrice) : null;
      for (const key of ['name', 'typeId', 'sku', 'barcode', 'linkedMaterialId', 'isActive', 'sortOrder'])
        if (input[key] !== undefined) value[key] = input[key];
      if (input.retailQuantitySmall !== undefined)
        value.retailQuantitySmall = toDecimal128(input.retailQuantitySmall);
      if (input.sellingPrice !== undefined) value.sellingPrice = toDecimal128(input.sellingPrice);
      if (input.name) value.normalizedName = normalizeName(input.name);
      value.updatedBy = context.actorId;
      await value.save({ session: tx.session });

      await emitProductOutboxEvent(
        'products.size.updated',
        {
          sizeId: String(value._id),
          productId: String(value.productId),
          sellingPrice: toApiString(value.sellingPrice)
        },
        context,
        tx
      );

      // PRD-C14: Forensic audit log when product size sellingPrice changes
      if (
        input.sellingPrice !== undefined &&
        previousPrice !== null &&
        compare(previousPrice, input.sellingPrice) !== 0
      ) {
        await recordProductAudit(
          {
            action: 'PRODUCT_SIZE_PRICE_CHANGED',
            severity: 'WARN',
            entityType: 'ProductSize',
            entityId: String(value._id),
            productId: String(value.productId),
            before: { sellingPrice: previousPrice },
            after: { sellingPrice: toApiString(value.sellingPrice) }
          },
          context,
          tx
        );
      }
      if (value.productId && typeof models.Product?.updateOne === 'function') {
        await models.Product.updateOne(
          { _id: value.productId },
          { $inc: { catalogVersion: 1 } },
          { session: tx.session }
        );
      }
      bumpMaterializedCatalogEpoch();
      return value;
    },
    context,
    context.transactionOptions
  );
}
export async function deleteProductSize(sizeId, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const size = await models.ProductSize.findById(sizeId).session(tx.session);
      if (!size || size.isDeleted)
        throw new ApiError({
          code: 'SIZE_NOT_FOUND',
          status: 404,
          messageAr: 'الحجم غير موجود'
        });

      // PRD-S18: Historical sales deletion guard
      const historyChecker = context.ordersPort?.hasOrderHistoryForProduct ?? (context.orderModels ? hasOrderHistoryForProduct : null);
      const history =
        typeof historyChecker === 'function'
          ? await historyChecker({ productSizeId: sizeId }, { ...context, ...tx })
          : { hasHistory: false, count: 0 };
      if (context.hardDelete === true && history?.hasHistory) {
        throw new ApiError({
          code: 'PRODUCT_SIZE_HAS_HISTORICAL_SALES',
          status: 409,
          messageAr: 'لا يمكن الحذف النهائي للحجم لوجود مبيعات تاريخية مرتبطة به'
        });
      }

      const now = new Date();
      if (typeof size.save === 'function') {
        size.isActive = false;
        size.isDeleted = true;
        size.deletedAt = now;
        size.deletedBy = context.actorId ?? null;
        await size.save({ session: tx.session });
      } else if (typeof models.ProductSize.updateOne === 'function') {
        await models.ProductSize.updateOne(
          { _id: sizeId },
          {
            $set: {
              isActive: false,
              isDeleted: true,
              deletedAt: now,
              deletedBy: context.actorId ?? null
            }
          },
          { session: tx.session }
        );
      } else if (typeof models.ProductSize.deleteOne === 'function') {
        await models.ProductSize.deleteOne({ _id: sizeId }, { session: tx.session });
      }

      // PRD-C10 & PRD-D02: Soft delete recipe of this size
      if (typeof models.ProductRecipe?.updateMany === 'function') {
        await models.ProductRecipe.updateMany(
          { productSizeId: sizeId },
          {
            $set: {
              isDeleted: true,
              deletedAt: now,
              deletedBy: context.actorId ?? null
            }
          },
          { session: tx.session }
        );
      }
      if (size.productId && typeof models.Product?.updateOne === 'function') {
        await models.Product.updateOne(
          { _id: size.productId },
          { $inc: { catalogVersion: 1 } },
          { session: tx.session }
        );
      }
      bumpMaterializedCatalogEpoch();

      await emitProductOutboxEvent(
        'products.size.deleted',
        { sizeId: String(sizeId), productId: size.productId ? String(size.productId) : null },
        context,
        tx
      );

      return {
        id: String(sizeId),
        softDeleted: true,
        historicalSalesProtected: Boolean(history?.hasHistory)
      };
    },
    context,
    context.transactionOptions
  );
}
export async function deleteProduct(productId, context = {}) {
  let mediaToRelease = null;
  const result = await runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const product = await models.Product.findById(productId).session(tx.session);
      if (!product || product.isDeleted)
        throw new ApiError({
          code: 'PRODUCT_NOT_FOUND',
          status: 404,
          messageAr: 'المنتج غير موجود'
        });

      // PRD-S18: Historical sales deletion guard
      const historyChecker = context.ordersPort?.hasOrderHistoryForProduct ?? (context.orderModels ? hasOrderHistoryForProduct : null);
      const history =
        typeof historyChecker === 'function'
          ? await historyChecker({ productId }, { ...context, ...tx })
          : { hasHistory: false, count: 0 };
      if (context.hardDelete === true && history?.hasHistory) {
        throw new ApiError({
          code: 'PRODUCT_HAS_HISTORICAL_SALES',
          status: 409,
          messageAr: 'لا يمكن الحذف النهائي للمنتج لوجود مبيعات تاريخية مرتبطة به'
        });
      }

      const previousImageId = product.imageId ? String(product.imageId) : null;
      if (previousImageId) {
        mediaToRelease = previousImageId;
      }
      const now = new Date();
      const softDeleteChildPatch = {
        $set: {
          isActive: false,
          isDeleted: true,
          deletedAt: now,
          deletedBy: context.actorId ?? null
        }
      };
      if (typeof models.ProductAddon?.updateMany === 'function') {
        await models.ProductAddon.updateMany({ productId }, softDeleteChildPatch, {
          session: tx.session
        });
      } else if (typeof models.ProductAddon?.deleteMany === 'function') {
        await models.ProductAddon.deleteMany({ productId }, { session: tx.session });
      }
      if (typeof models.ProductSize?.updateMany === 'function') {
        // PRD-C10 & PRD-D02: Cascade soft-delete recipes belonging to product sizes
        if (typeof models.ProductSize?.find === 'function' && typeof models.ProductRecipe?.updateMany === 'function') {
          const productSizes = await models.ProductSize.find({ productId }, { _id: 1 }).session(tx.session);
          const pSizeIds = (productSizes || []).map((s) => s._id);
          if (pSizeIds.length > 0) {
            await models.ProductRecipe.updateMany(
              { productSizeId: { $in: pSizeIds } },
              softDeleteChildPatch,
              { session: tx.session }
            );
          }
        }
        await models.ProductSize.updateMany({ productId }, softDeleteChildPatch, {
          session: tx.session
        });
      } else if (typeof models.ProductSize?.deleteMany === 'function') {
        await models.ProductSize.deleteMany({ productId }, { session: tx.session });
      }
      if (typeof models.ProductType?.updateMany === 'function') {
        await models.ProductType.updateMany({ productId }, softDeleteChildPatch, {
          session: tx.session
        });
      } else if (typeof models.ProductType?.deleteMany === 'function') {
        await models.ProductType.deleteMany({ productId }, { session: tx.session });
      }
      if (typeof product.save === 'function') {
        product.status = PRODUCT_STATUSES.INACTIVE;
        product.isVisibleInMenu = false;
        product.isDeleted = true;
        product.deletedAt = now;
        product.deletedBy = context.actorId ?? null;
        product.catalogVersion = (product.catalogVersion ?? 1) + 1;
        await product.save({ session: tx.session });
      } else if (typeof models.Product.updateOne === 'function') {
        await models.Product.updateOne(
          { _id: productId },
          {
            $set: {
              status: PRODUCT_STATUSES.INACTIVE,
              isVisibleInMenu: false,
              isDeleted: true,
              deletedAt: now,
              deletedBy: context.actorId ?? null
            },
            $inc: { catalogVersion: 1 }
          },
          { session: tx.session }
        );
      } else if (typeof models.Product.deleteOne === 'function') {
        await models.Product.deleteOne({ _id: productId }, { session: tx.session });
      }

      // PRD-C14: Forensic audit trail for product deletion
      await recordProductAudit(
        {
          action: 'PRODUCT_DELETED',
          severity: 'WARN',
          entityType: 'Product',
          entityId: String(productId),
          name: product.name
        },
        context,
        tx
      );

      // PRD-S03: Transactional outbox event for product deletion
      await emitProductOutboxEvent(
        'products.product.deleted',
        { productId: String(productId), name: product.name },
        context,
        tx
      );

      return {
        id: String(productId),
        softDeleted: true,
        releasedImageId: previousImageId,
        historicalSalesProtected: Boolean(history?.hasHistory)
      };
    },
    context,
    context.transactionOptions
  );

  // PRD-S15: Post-Commit Media Dispatcher
  if (mediaToRelease && context.mediaPort?.releaseUnused) {
    try {
      await context.mediaPort.releaseUnused(mediaToRelease, context);
    } catch {
      // non-blocking post-commit cleanup
    }
  }

  return result;
}
export async function createAddon(productId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const resolvedProductId = productId ?? input.productId ?? null;
      const scope =
        input.scope ??
        (resolvedProductId
          ? ADDON_SCOPES.PRODUCT
          : input.categoryId
            ? ADDON_SCOPES.CATEGORY
            : ADDON_SCOPES.GLOBAL);
      if (scope === ADDON_SCOPES.PRODUCT) {
        if (!resolvedProductId)
          throw new ApiError({
            code: 'PRODUCT_ID_REQUIRED_FOR_ADDON',
            status: 422,
            messageAr: 'يجب تحديد المنتج للإضافة الخاصة بصنف'
          });
        await activeProduct(resolvedProductId, models, tx.session);
      } else if (scope === ADDON_SCOPES.CATEGORY) {
        if (!input.categoryId)
          throw new ApiError({
            code: 'CATEGORY_ID_REQUIRED_FOR_ADDON',
            status: 422,
            messageAr: 'يجب تحديد القسم للإضافة الخاصة بقسم'
          });
        await activeCategory(input.categoryId, models, tx.session);
      }
      let validatedIngredients = [];
      if (Array.isArray(input.ingredients) && input.ingredients.length > 0) {
        const validated = await validateRecipeIngredients(input.ingredients, {
          ...context,
          ...tx,
          productModels: models
        });
        validatedIngredients = validated.map((v) => v.ingredient);
        await (
          context.inventoryPort?.lockMaterialSupplierAndUnits ?? lockMaterialSupplierAndUnits
        )(
          validated.map((v) => v.material._id),
          'RECIPE_USE',
          { ...context, ...tx, inventoryModels: { RawMaterial: models.RawMaterial } }
        );
      }
      const [value] = await models.ProductAddon.create(
        [
          {
            ...input,
            scope,
            productId: scope === ADDON_SCOPES.PRODUCT ? resolvedProductId : null,
            categoryId: scope === ADDON_SCOPES.CATEGORY ? input.categoryId : null,
            normalizedName: normalizeName(input.name),
            sellingPrice: toDecimal128(input.sellingPrice),
            ingredients: validatedIngredients
          }
        ],
        { session: tx.session }
      );
      await emitProductOutboxEvent(
        'products.addon.created',
        { addonId: String(value._id), scope, productId: value.productId ? String(value.productId) : null },
        context,
        tx
      );
      return value;
    },
    context,
    context.transactionOptions
  );
}
export async function updateAddon(id, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const value = await models.ProductAddon.findOne({
        _id: id,
        version: input.expectedVersion,
        isDeleted: { $ne: true }
      }).session(tx.session);
      if (!value) throw conflict('ADDON_VERSION_CONFLICT', 'الإضافة غير موجودة أو تم تعديلها');
      const previousPrice = value.sellingPrice !== undefined ? toApiString(value.sellingPrice) : null;
      for (const key of ['name', 'scope', 'categoryId', 'notes', 'isActive', 'sortOrder'])
        if (input[key] !== undefined) value[key] = input[key];
      if (input.sellingPrice !== undefined) value.sellingPrice = toDecimal128(input.sellingPrice);
      if (input.name) value.normalizedName = normalizeName(input.name);
      if (Array.isArray(input.ingredients)) {
        if (input.ingredients.length > 0) {
          const validated = await validateRecipeIngredients(input.ingredients, {
            ...context,
            ...tx,
            productModels: models
          });
          value.ingredients = validated.map((v) => v.ingredient);
          await (
            context.inventoryPort?.lockMaterialSupplierAndUnits ?? lockMaterialSupplierAndUnits
          )(
            validated.map((v) => v.material._id),
            'RECIPE_USE',
            { ...context, ...tx, inventoryModels: { RawMaterial: models.RawMaterial } }
          );
        } else {
          value.ingredients = [];
        }
      }
      await value.save({ session: tx.session });
      await emitProductOutboxEvent(
        'products.addon.updated',
        { addonId: String(value._id), productId: value.productId ? String(value.productId) : null },
        context,
        tx
      );
      // PRD-C14: Forensic audit trail when addon price changes
      if (
        input.sellingPrice !== undefined &&
        previousPrice !== null &&
        compare(previousPrice, input.sellingPrice) !== 0
      ) {
        await recordProductAudit(
          {
            action: 'PRODUCT_ADDON_PRICE_CHANGED',
            severity: 'WARN',
            entityType: 'ProductAddon',
            entityId: String(value._id),
            before: { sellingPrice: previousPrice },
            after: { sellingPrice: toApiString(value.sellingPrice) }
          },
          context,
          tx
        );
      }
      if (value.productId && typeof models.Product?.updateOne === 'function') {
        await models.Product.updateOne(
          { _id: value.productId },
          { $inc: { catalogVersion: 1 } },
          { session: tx.session }
        );
      }
      bumpMaterializedCatalogEpoch();
      return value;
    },
    context,
    context.transactionOptions
  );
}

/**
 * PRD-S17: Soft-delete central or product addon while preserving historical sales snapshots.
 */
export async function deleteAddon(id, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const query = models.ProductAddon.findById(id);
      const addon =
        typeof query?.session === 'function' ? await query.session(tx.session) : await query;
      if (!addon || addon.isDeleted) {
        throw new ApiError({
          code: 'ADDON_NOT_FOUND',
          status: 404,
          messageAr: 'الإضافة غير موجودة'
        });
      }
      const now = new Date();
      addon.isActive = false;
      addon.isDeleted = true;
      addon.deletedAt = now;
      addon.deletedBy = context.actorId ?? null;
      if (typeof addon.save === 'function') {
        await addon.save({ session: tx.session });
      } else if (typeof models.ProductAddon.updateOne === 'function') {
        await models.ProductAddon.updateOne(
          { _id: id },
          {
            $set: {
              isActive: false,
              isDeleted: true,
              deletedAt: now,
              deletedBy: context.actorId ?? null
            }
          },
          { session: tx.session }
        );
      }
      await emitProductOutboxEvent(
        'products.addon.deleted',
        {
          addonId: String(id),
          scope: addon.scope ?? ADDON_SCOPES.PRODUCT,
          productId: addon.productId ? String(addon.productId) : null
        },
        context,
        tx
      );
      return { id: String(id), softDeleted: true };
    },
    context,
    context.transactionOptions
  );
}

/**
 * PRD-S20: Bulk menu ingestion port for importing categories and products with optional default size/price.
 */
export async function importCatalogBundle(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const categoriesInput = Array.isArray(input?.categories) ? input.categories : [];
      const productsInput = Array.isArray(input?.products) ? input.products : [];
      const categoryByName = new Map();
      let categoriesCreated = 0;
      let productsCreated = 0;
      let sizesCreated = 0;

      // Load existing active categories to map by normalizedName
      if (typeof models.ProductCategory?.find === 'function') {
        const existingCats = await models.ProductCategory.find({
          isDeleted: { $ne: true }
        }).session(tx.session);
        for (const cat of existingCats) {
          categoryByName.set(cat.normalizedName ?? normalizeName(cat.name), cat);
        }
      }

      for (const catIn of categoriesInput) {
        const norm = normalizeName(catIn.name);
        if (!categoryByName.has(norm)) {
          const [created] = await models.ProductCategory.create(
            [
              {
                name: catIn.name,
                normalizedName: norm,
                description: catIn.description ?? '',
                sortOrder: catIn.sortOrder ?? 0,
                isActive: catIn.isActive ?? true
              }
            ],
            { session: tx.session }
          );
          categoryByName.set(norm, created);
          categoriesCreated += 1;
        }
      }

      for (const prodIn of productsInput) {
        let resolvedCategoryId = prodIn.categoryId ?? null;
        if (!resolvedCategoryId && prodIn.categoryName) {
          const normCat = normalizeName(prodIn.categoryName);
          let cat = categoryByName.get(normCat);
          if (!cat) {
            const [createdCat] = await models.ProductCategory.create(
              [
                {
                  name: prodIn.categoryName,
                  normalizedName: normCat,
                  description: '',
                  sortOrder: 0,
                  isActive: true
                }
              ],
              { session: tx.session }
            );
            cat = createdCat;
            categoryByName.set(normCat, createdCat);
            categoriesCreated += 1;
          }
          resolvedCategoryId = cat._id;
        }
        if (!resolvedCategoryId) {
          throw new ApiError({
            code: 'CATEGORY_REQUIRED_FOR_IMPORT',
            status: 422,
            messageAr: `يجب تحديد القسم للمنتج المستورد: ${prodIn.name}`
          });
        }

        const archetype = prodIn.archetype ?? PRODUCT_ARCHETYPES.SIMPLE;
        const [createdProduct] = await models.Product.create(
          [
            {
              name: prodIn.name,
              normalizedName: normalizeName(prodIn.name),
              description: prodIn.description ?? '',
              categoryId: resolvedCategoryId,
              archetype,
              sku: prodIn.sku ?? null,
              barcode: prodIn.barcode ?? null,
              status: prodIn.status ?? PRODUCT_STATUSES.ACTIVE,
              isVisibleInMenu: prodIn.isVisibleInMenu ?? true
            }
          ],
          { session: tx.session }
        );
        productsCreated += 1;

        if (prodIn.sellingPrice !== undefined && prodIn.sellingPrice !== null) {
          let typeId = null;
          if (typeof models.ProductType?.create === 'function') {
            const [defaultType] = await models.ProductType.create(
              [
                {
                  productId: createdProduct._id,
                  name: DEFAULT_SIMPLE_TYPE_NAME,
                  normalizedName: normalizeName(DEFAULT_SIMPLE_TYPE_NAME),
                  allowedMaterialIds: [],
                  sortOrder: 0,
                  isActive: true
                }
              ],
              { session: tx.session }
            );
            typeId = defaultType._id;
          }
          if (typeof models.ProductSize?.create === 'function') {
            await models.ProductSize.create(
              [
                {
                  productId: createdProduct._id,
                  typeId,
                  name: prodIn.sizeName || DEFAULT_SIMPLE_TYPE_NAME,
                  normalizedName: normalizeName(prodIn.sizeName || DEFAULT_SIMPLE_TYPE_NAME),
                  sku: prodIn.sku ?? null,
                  barcode: prodIn.barcode ?? null,
                  sellingPrice: toDecimal128(prodIn.sellingPrice),
                  sortOrder: 0,
                  isActive: true
                }
              ],
              { session: tx.session }
            );
            sizesCreated += 1;
          }
        }
      }

      await emitProductOutboxEvent(
        'products.catalog.imported',
        { categoriesCreated, productsCreated, sizesCreated },
        context,
        tx
      );

      return {
        imported: true,
        categoriesCreated,
        productsCreated,
        sizesCreated
      };
    },
    context,
    context.transactionOptions
  );
}

export const productDto = (v) => ({
  id: String(v._id),
  name: v.name,
  description: v.description ?? '',
  archetype: v.archetype ?? PRODUCT_ARCHETYPES.VARIANT_MATRIX,
  sku: v.sku ?? null,
  barcode: v.barcode ?? null,
  linkedMaterialId: v.linkedMaterialId ? String(v.linkedMaterialId) : null,
  retailQuantitySmall: v.retailQuantitySmall ? toApiString(v.retailQuantitySmall) : '1',
  imageId: v.imageId ? String(v.imageId) : null,
  imageUrl: v.imageUrl ?? (v.imageId ? `/api/v1/media/${String(v.imageId)}/content` : null),
  categoryId: String(v.categoryId),
  isVisibleInMenu: v.isVisibleInMenu,
  isTemporarilyUnavailable: Boolean(v.isTemporarilyUnavailable),
  unavailableReason: v.unavailableReason ?? null,
  unavailableSince: v.unavailableSince ?? null,
  status: v.status,
  isDeleted: Boolean(v.isDeleted),
  catalogVersion: v.catalogVersion ?? 1,
  version: v.version ?? 0
});
export const typeDto = (v) => ({
  id: String(v._id),
  productId: String(v.productId),
  name: v.name,
  allowedMaterialIds: (v.allowedMaterialIds ?? []).map(String),
  isActive: v.isActive,
  sortOrder: v.sortOrder,
  version: v.version ?? 0
});
export const sizeDto = (v) => ({
  id: String(v._id),
  productId: String(v.productId),
  typeId: v.typeId ? String(v.typeId) : null,
  name: v.name,
  sku: v.sku ?? null,
  barcode: v.barcode ?? null,
  linkedMaterialId: v.linkedMaterialId ? String(v.linkedMaterialId) : null,
  retailQuantitySmall: v.retailQuantitySmall ? toApiString(v.retailQuantitySmall) : '1',
  sellingPrice: toApiString(v.sellingPrice),
  currency: v.currency,
  isTemporarilyUnavailable: Boolean(v.isTemporarilyUnavailable),
  unavailableReason: v.unavailableReason ?? null,
  isActive: v.isActive,
  sortOrder: v.sortOrder,
  version: v.version ?? 0
});
export const addonDto = (v) => ({
  id: String(v._id),
  scope: v.scope ?? ADDON_SCOPES.PRODUCT,
  productId: v.productId ? String(v.productId) : null,
  categoryId: v.categoryId ? String(v.categoryId) : null,
  name: v.name,
  notes: v.notes ?? '',
  sellingPrice: toApiString(v.sellingPrice),
  currency: v.currency,
  ingredients: (v.ingredients ?? []).map((i) => ({
    materialId: String(i.materialId),
    quantitySmall: toApiString(i.quantitySmall),
    prepLossPercent: Number(i.prepLossPercent ?? 0),
    smallUnitId: i.smallUnitId ? String(i.smallUnitId) : null,
    materialName: i.materialNameSnapshot ?? null,
    unitName: i.unitNameSnapshot ?? null
  })),
  isActive: v.isActive,
  sortOrder: v.sortOrder,
  version: v.version ?? 0
});
