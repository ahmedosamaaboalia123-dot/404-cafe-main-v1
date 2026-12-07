import { validateService } from '../../platform/http/validate-service.js';
import { createMaterialBody, updateMaterialBody } from './inventory.validation.js';
import { compare, toApiString, toDecimal128 } from '../../platform/database/decimal.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { ApiError } from '../../platform/http/api-error.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { normalizeName } from '../../shared/utils/normalize-name.js';
import { assertSupplierExists } from '../suppliers/supplier.public-service.js';
import { InventoryAllocation, InventoryMovement, MeasurementUnit, RawMaterial, RawMaterialBatch } from './inventory.models.js';
import { PurchaseItem } from '../purchases/purchase.models.js';
import { PurchaseReturnItem } from '../purchase-returns/purchase-return.models.js';
import { ProductRecipe, ProductType } from '../products/product.models.js';
import { calculateConversionFactor } from './unit.service.js';

const defaults = { MeasurementUnit, RawMaterial };
export async function createRawMaterial(input, context = {}) {
  input = validateService(createMaterialBody, input);
  try {
    return await runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const normalizedName = normalizeName(input.name);

      // INV-F13: Duplicate material name check among active materials
      if (typeof models.RawMaterial.findOne === 'function') {
        const query = models.RawMaterial.findOne({
          normalizedName,
          status: { $ne: 'ARCHIVED' }
        });
        const existingName = typeof query?.session === 'function' ? await query.session(tx.session) : await query;
        if (existingName && existingName.normalizedName === normalizedName) {
          throw new ApiError({
            code: 'DUPLICATE_MATERIAL_NAME',
            status: 409,
            messageAr: `توجد مادة خام مسجلة بالفعل بهذا الاسم: ${existingName.name}`
          });
        }
      }

      if (input.supplierId) {
        const sup = await (context.suppliersPort?.assertSupplierExists ?? assertSupplierExists)(
          input.supplierId,
          { ...context, ...tx, models: context.supplierModels }
        );
        if (sup && (sup.status === 'ARCHIVED' || sup.isArchived === true)) {
          throw new ApiError({
            code: 'SUPPLIER_ARCHIVED',
            status: 409,
            messageAr: 'لا يمكن ربط المادة بمورد مؤرشف'
          });
        }
      }
      if (input.maxStockSmall !== undefined && compare(input.maxStockSmall, input.minStockSmall) < 0) {
        throw new ApiError({
          code: 'INVALID_STOCK_THRESHOLDS',
          status: 422,
          messageAr: 'الحد الأقصى للمخزون يجب أن يكون أكبر من أو يساوي الحد الأدنى'
        });
      }
      const [largeUnit, smallUnit] = await Promise.all([
        models.MeasurementUnit.findById(input.largeUnitId).session(tx.session),
        models.MeasurementUnit.findById(input.smallUnitId).session(tx.session)
      ]);
      if (!largeUnit?.isActive || !smallUnit?.isActive)
        throw new ApiError({
          code: 'UNIT_NOT_ACTIVE',
          status: 422,
          messageAr: 'وحدة القياس غير موجودة أو متوقفة'
        });
      // INV-C14: If large unit is CONTAINER, custom conversionFactor (piece count) is permitted if >= 1
      if (largeUnit.kind !== 'CONTAINER') {
        const derived = calculateConversionFactor(largeUnit, smallUnit);
        if (compare(derived, input.conversionFactor) !== 0)
          throw new ApiError({
            code: 'CONVERSION_FACTOR_MISMATCH',
            status: 422,
            messageAr: 'معامل التحويل لا يطابق الوحدات المختارة'
          });
      } else if (compare(input.conversionFactor, '1') < 0) {
        throw new ApiError({
          code: 'CONVERSION_FACTOR_MISMATCH',
          status: 422,
          messageAr: 'عدد القطع في الكرتونة يجب ألا يقل عن 1'
        });
      }
      const [material] = await models.RawMaterial.create(
        [
          {
            ...input,
            sku: input.sku?.trim() || undefined,
            barcode: input.barcode?.trim() || undefined,
            normalizedName: normalizeName(input.name),
            conversionFactor: toDecimal128(input.conversionFactor),
            smallQuantityStep: toDecimal128(input.smallQuantityStep),
            referenceLargeUnitPrice: input.referenceLargeUnitPrice
              ? toDecimal128(input.referenceLargeUnitPrice)
              : undefined,
            minStockSmall: toDecimal128(input.minStockSmall),
            maxStockSmall: input.maxStockSmall ? toDecimal128(input.maxStockSmall) : undefined,
            prepLossPercent: input.prepLossPercent ? toDecimal128(input.prepLossPercent) : undefined,
            compositeRecipe: Array.isArray(input.compositeRecipe)
              ? input.compositeRecipe.map((cr) => ({
                  materialId: cr.materialId,
                  quantitySmall: toDecimal128(cr.quantitySmall)
                }))
              : [],
            operationRequestId: context.operationRequestId,
            createdBy: context.actorId
          }
        ],
        { session: tx.session }
      );
      return material;
    },
    context,
    context.transactionOptions
  );
  } catch (error) {
    if (error?.code !== 11000) throw error;
    // INV-D12: Distinguish duplicate name / SKU collision from operationRequestId replay
    const pattern = error.keyPattern || {};
    const keyVal = error.keyValue || {};
    if (pattern.normalizedName || keyVal.normalizedName) {
      throw new ApiError({
        code: 'DUPLICATE_MATERIAL_NAME',
        status: 409,
        messageAr: 'توجد مادة خام مسجلة بالفعل بهذا الاسم'
      });
    }
    if (pattern.sku || keyVal.sku) {
      throw new ApiError({
        code: 'DUPLICATE_MATERIAL_SKU',
        status: 409,
        messageAr: 'كود الصنف (SKU) مسجل لمادة أخرى بالفعل'
      });
    }
    if (!context.operationRequestId) throw error;
    const models = context.models ?? defaults;
    const replayed = await models.RawMaterial.findOne({
      operationRequestId: context.operationRequestId
    }).lean();
    if (!replayed)
      throw new ApiError({
        code: 'MATERIAL_WRITE_CONFLICT',
        status: 409,
        messageAr: 'تعارض في إنشاء المادة، أعد تحميل الصفحة'
      });
    return { ...replayed, replayed: true };
  }
}
export async function updateRawMaterial(id, input, context = {}) {
  input = validateService(updateMaterialBody, input);
  try {
    return await runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const material = await models.RawMaterial.findOne({
        _id: id,
        version: input.expectedVersion
      }).session(tx.session);
      if (!material)
        throw new ApiError({
          code: 'MATERIAL_VERSION_CONFLICT',
          status: 409,
          messageAr: 'المادة غير موجودة أو تم تعديلها'
        });
      // PRD-F04 (XMOD-14): Lock measurement units when material is used in batches/recipes, but allow multi-supplier updates (supplierId / suppliers)
      const lockedFields = [
        'largeUnitId',
        'smallUnitId',
        'conversionFactor',
        'smallQuantityStep'
      ];
      if (
        material.unitsLocked &&
        lockedFields.some(
          (key) => input[key] !== undefined && String(input[key]) !== String(material[key])
        )
      )
        throw new ApiError({
          code: 'MATERIAL_UNITS_LOCKED',
          status: 409,
          messageAr: 'لا يمكن تغيير وحدات القياس بعد استخدام المادة في الدفعات أو الوصفات'
        });
      if (input.supplierId) {
        const sup = await (context.suppliersPort?.assertSupplierExists ?? assertSupplierExists)(
          input.supplierId,
          { ...context, ...tx, models: context.supplierModels }
        );
        if (sup && (sup.status === 'ARCHIVED' || sup.isArchived === true)) {
          throw new ApiError({
            code: 'SUPPLIER_ARCHIVED',
            status: 409,
            messageAr: 'لا يمكن ربط المادة بمورد مؤرشف'
          });
        }
      }
      const nextMinStock = input.minStockSmall ?? material.minStockSmall;
      const nextMaxStock = input.maxStockSmall ?? material.maxStockSmall;
      if (nextMaxStock != null && nextMinStock != null && compare(nextMaxStock, nextMinStock) < 0) {
        throw new ApiError({
          code: 'INVALID_STOCK_THRESHOLDS',
          status: 422,
          messageAr: 'الحد الأقصى للمخزون يجب أن يكون أكبر من أو يساوي الحد الأدنى'
        });
      }
      const nextLargeUnitId = input.largeUnitId ?? material.largeUnitId;
      const nextSmallUnitId = input.smallUnitId ?? material.smallUnitId;
      if (String(nextLargeUnitId) === String(nextSmallUnitId)) throw new ApiError({ code: 'SAME_MATERIAL_UNITS', status: 422, messageAr: 'الوحدة الكبيرة يجب أن تختلف عن الصغيرة' });
      if (
        input.largeUnitId !== undefined ||
        input.smallUnitId !== undefined ||
        input.conversionFactor !== undefined
      ) {
        const [largeUnit, smallUnit] = await Promise.all([
          models.MeasurementUnit.findById(nextLargeUnitId).session(tx.session),
          models.MeasurementUnit.findById(nextSmallUnitId).session(tx.session)
        ]);
        if (!largeUnit?.isActive || !smallUnit?.isActive)
          throw new ApiError({
            code: 'UNIT_NOT_ACTIVE',
            status: 422,
            messageAr: 'وحدة القياس غير موجودة أو متوقفة'
          });
        if (largeUnit.kind !== 'CONTAINER') {
          const derived = calculateConversionFactor(largeUnit, smallUnit);
          if (compare(derived, input.conversionFactor ?? material.conversionFactor) !== 0)
            throw new ApiError({
              code: 'CONVERSION_FACTOR_MISMATCH',
              status: 422,
              messageAr: 'معامل التحويل لا يطابق الوحدات المختارة'
            });
        } else if (compare(input.conversionFactor ?? material.conversionFactor, '1') < 0) {
          throw new ApiError({
            code: 'CONVERSION_FACTOR_MISMATCH',
            status: 422,
            messageAr: 'عدد القطع في الكرتونة يجب ألا يقل عن 1'
          });
        }
      }
      for (const key of [
        'name',
        'category',
        'supplierId',
        'suppliers',
        'largeUnitId',
        'smallUnitId',
        'storageCondition',
        'expiryAlertDays',
        'isComposite'
      ])
        if (input[key] !== undefined) material[key] = input[key];
      if (input.sku !== undefined) material.sku = input.sku.trim() || undefined;
      if (input.barcode !== undefined) material.barcode = input.barcode.trim() || undefined;
      if (input.allergens !== undefined) material.allergens = input.allergens;
      if (Array.isArray(input.compositeRecipe)) {
        material.compositeRecipe = input.compositeRecipe.map((cr) => ({
          materialId: cr.materialId,
          quantitySmall: toDecimal128(cr.quantitySmall)
        }));
      }
      for (const key of [
        'conversionFactor',
        'smallQuantityStep',
        'referenceLargeUnitPrice',
        'minStockSmall',
        'maxStockSmall',
        'prepLossPercent'
      ])
        if (input[key] !== undefined) material[key] = toDecimal128(input[key]);
      if (input.name) material.normalizedName = normalizeName(input.name);
      material.updatedBy = context.actorId;
      await material.save({ session: tx.session });
      return material;
    },
    context,
    context.transactionOptions
  );
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const pattern = error.keyPattern || {};
    const keyVal = error.keyValue || {};
    if (pattern.normalizedName || keyVal.normalizedName) {
      throw new ApiError({
        code: 'DUPLICATE_MATERIAL_NAME',
        status: 409,
        messageAr: 'توجد مادة خام مسجلة بالفعل بهذا الاسم'
      });
    }
    if (pattern.sku || keyVal.sku) {
      throw new ApiError({
        code: 'DUPLICATE_MATERIAL_SKU',
        status: 409,
        messageAr: 'كود الصنف (SKU) مسجل لمادة أخرى بالفعل'
      });
    }
    throw error;
  }
}
export async function deleteRawMaterial(id, input, context = {}) {
  return runInTransaction(async (tx) => {
    const models = context.models ?? defaults;
    const material = await models.RawMaterial.findOne({ _id: id, version: input.expectedVersion }).session(tx.session);
    if (!material) throw new ApiError({ code: 'MATERIAL_VERSION_CONFLICT', status: 409, messageAr: 'المادة غير موجودة أو تم تعديلها' });
    const linked = context.materialDeleteModels ?? { RawMaterialBatch, InventoryMovement, InventoryAllocation, PurchaseItem, PurchaseReturnItem, ProductRecipe, ProductType };
    const count = (model, query) => model.countDocuments(query).session(tx.session);
    const [batches, movements, allocations, purchaseItems, returns, recipes, allowedTypes] = await Promise.all([
      count(linked.RawMaterialBatch, { materialId: material._id }), count(linked.InventoryMovement, { materialId: material._id }),
      count(linked.InventoryAllocation, { materialId: material._id }), count(linked.PurchaseItem, { materialId: material._id }),
      count(linked.PurchaseReturnItem, { materialId: material._id }), count(linked.ProductRecipe, { 'ingredients.materialId': material._id }),
      count(linked.ProductType, { allowedMaterialIds: material._id })
    ]);
    const blockers = { ...(batches ? { batches } : {}), ...(movements ? { movements } : {}), ...(allocations ? { allocations } : {}), ...(purchaseItems ? { purchaseItems } : {}), ...(returns ? { returns } : {}), ...(recipes ? { recipes } : {}), ...(allowedTypes ? { allowedTypes } : {}) };

    // INV-F09: Soft Delete / Archiving preserves historical data instead of physical delete
    material.status = 'ARCHIVED';
    material.isArchived = true;
    material.archivedAt = new Date();
    material.archivedBy = context.actorId;
    material.archiveReason = input.reason;
    material.updatedBy = context.actorId;
    await material.save({ session: tx.session });

    const auditContext = { ...context, ...tx };
    if (typeof context.writeAudit === 'function') {
      await context.writeAudit({ eventType: 'MATERIAL_ARCHIVED', category: 'INVENTORY', module: 'inventory', action: 'ARCHIVE', actor: { type: context.actorType, id: context.actorId }, entity: { type: 'RawMaterial', id: material._id }, metadataSafe: { name: material.name, supplierId: String(material.supplierId), reason: input.reason, blockersCount: Object.keys(blockers).length }, result: 'SUCCESS', severity: 'INFO', requestId: context.requestId }, auditContext);
    } else if (typeof writeAudit === 'function' && (models === defaults || context.auditModel)) {
      await writeAudit({ eventType: 'MATERIAL_ARCHIVED', category: 'INVENTORY', module: 'inventory', action: 'ARCHIVE', actor: { type: context.actorType, id: context.actorId }, entity: { type: 'RawMaterial', id: material._id }, metadataSafe: { name: material.name, supplierId: String(material.supplierId), reason: input.reason, blockersCount: Object.keys(blockers).length }, result: 'SUCCESS', severity: 'INFO', requestId: context.requestId }, auditContext);
    }
    if (typeof context.enqueueDomainEvent === 'function') {
      await context.enqueueDomainEvent({ aggregateType: 'RawMaterial', aggregateId: String(material._id), eventType: 'material.archived', payload: { materialId: String(material._id), name: material.name, reason: input.reason }, sequence: Number(input.expectedVersion) + 1 }, auditContext);
    } else if (typeof enqueueDomainEvent === 'function' && (models === defaults || context.outboxModel)) {
      const outboxSeq = models === defaults
        ? await nextSequence(`outbox:RawMaterial:${material._id}`, auditContext)
        : Number(input.expectedVersion) + 1;
      await enqueueDomainEvent({ aggregateType: 'RawMaterial', aggregateId: String(material._id), eventType: 'material.archived', payload: { materialId: String(material._id), name: material.name, reason: input.reason }, sequence: outboxSeq }, auditContext);
    }
    return { deleted: true, archived: true, materialId: String(material._id) };
  }, context, context.transactionOptions);
}
export const toMaterialDto = (material) => ({
  id: String(material._id),
  name: material.name,
  sku: material.sku ?? null,
  barcode: material.barcode ?? null,
  category: material.category ?? 'BEVERAGE_INGREDIENT',
  supplierId: material.supplierId ? String(material.supplierId) : null,
  suppliers: (material.suppliers || []).map(String),
  largeUnitId: String(material.largeUnitId),
  smallUnitId: String(material.smallUnitId),
  conversionFactor: toApiString(material.conversionFactor),
  smallQuantityStep: toApiString(material.smallQuantityStep),
  referenceLargeUnitPrice: material.referenceLargeUnitPrice
    ? toApiString(material.referenceLargeUnitPrice)
    : null,
  currency: material.currency,
  minStockSmall: toApiString(material.minStockSmall),
  maxStockSmall: material.maxStockSmall ? toApiString(material.maxStockSmall) : null,
  prepLossPercent: material.prepLossPercent ? toApiString(material.prepLossPercent) : '0',
  storageCondition: material.storageCondition ?? 'DRY',
  allergens: material.allergens || [],
  isComposite: Boolean(material.isComposite),
  status: material.status ?? 'ACTIVE',
  isArchived: Boolean(material.isArchived || material.status === 'ARCHIVED'),
  expiryAlertDays: material.expiryAlertDays,
  unitsLocked: material.unitsLocked,
  supplierLockedAt: material.supplierLockedAt ?? null,
  supplierLockReason: material.supplierLockReason ?? null,
  priorityVersion: material.priorityVersion,
  stockVersion: material.stockVersion,
  version: material.version ?? 0
});
