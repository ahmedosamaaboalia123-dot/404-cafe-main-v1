import { buildPageMeta, buildSkipLimit, parsePage } from '../../platform/database/pagination.js';
import { add, compare, divide, toApiString } from '../../platform/database/decimal.js';
import { ApiError } from '../../platform/http/api-error.js';
import { normalizeName } from '../../shared/utils/normalize-name.js';
import {
  InventoryMovement,
  MeasurementUnit,
  RawMaterial,
  RawMaterialBatch
} from './inventory.models.js';
import { toMaterialDto } from './material.service.js';
import { toUnitDto } from './unit.service.js';

const batchDto = (batch) => ({
  id: String(batch._id),
  batchNumber: batch.batchNumber,
  materialId: String(batch.materialId),
  supplierId: String(batch.supplierId),
  initialQuantitySmall: toApiString(batch.initialQuantitySmall),
  remainingQuantitySmall: toApiString(batch.remainingQuantitySmall),
  purchaseLargeUnitPrice: toApiString(batch.purchaseLargeUnitPrice),
  initialInventoryValue: toApiString(batch.initialInventoryValue),
  remainingInventoryValue: toApiString(batch.remainingInventoryValue),
  receivedOn: batch.receivedOn,
  expiryOn: batch.expiryOn,
  salePriority: batch.salePriority,
  version: batch.version ?? 0
});
const movementDto = (movement) => {
  const cf = movement?.materialSnapshot?.conversionFactor;
  const factor = cf == null ? null : Number(cf);
  const qtySmall = movement.quantitySmall;
  const qtyAfter = movement.quantityAfterSmall;
  const qtyLarge = factor > 0 ? divide(qtySmall, factor, 6) : null;
  const qtyAfterLarge = factor > 0 ? divide(qtyAfter, factor, 6) : null;
  return {
    id: String(movement._id),
    movementNo: movement.sequenceNo,
    materialId: String(movement.materialId),
    batchId: String(movement.batchId),
    kind: movement.kind,
    quantitySmall: toApiString(qtySmall),
    quantityLarge: qtyLarge == null ? null : toApiString(qtyLarge),
    quantityAfterSmall: toApiString(qtyAfter),
    quantityAfterLarge: qtyAfterLarge == null ? null : toApiString(qtyAfterLarge),
    inventoryValue: toApiString(movement.inventoryValue),
    inventoryValueAfter: toApiString(movement.inventoryValueAfter),
    occurredOn: movement.occurredOn,
    recordedAt: movement.recordedAt,
    recordedBy: String(movement.recordedBy),
    reason: movement.reason ?? '',
    sourceType: movement.sourceType,
    sourceId: movement.sourceId,
    conversionFactor: cf == null ? null : toApiString(cf)
  };
};

export async function getRawMaterialsScreen(filters = {}, context = {}) {
  const models = context.models ?? { RawMaterial, RawMaterialBatch, MeasurementUnit };
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const match = {};
  if (filters.status === 'ARCHIVED') {
    match.status = 'ARCHIVED';
  } else if (filters.status === 'ALL') {
    // Return both active and archived materials
  } else {
    match.status = { $ne: 'ARCHIVED' };
    match.isArchived = { $ne: true };
  }
  if (filters.supplierId) match.supplierId = filters.supplierId;
  if (filters.category) match.category = filters.category;
  if (filters.search) {
    const rawSearch = String(filters.search).trim();
    const escapedRaw = rawSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const normalized = normalizeName(rawSearch);
    const or = [
      { name: { $regex: escapedRaw, $options: 'i' } },
      { sku: { $regex: escapedRaw, $options: 'i' } },
      { barcode: { $regex: escapedRaw, $options: 'i' } }
    ];
    if (normalized) {
      or.unshift({ normalizedName: { $regex: `^${normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` } });
    }
    match.$or = or;
  }
  const [materials, totalItems, units, suppliers] = await Promise.all([
    models.RawMaterial.find(match).sort({ name: 1, _id: 1 }).skip(skip).limit(limit).lean(),
    models.RawMaterial.countDocuments(match),
    models.MeasurementUnit.find({ isActive: true }).sort({ kind: 1, physicalFactor: -1 }).lean(),
    context.suppliersPort?.listSummaries
      ? context.suppliersPort.listSummaries(context)
      : Promise.resolve([])
  ]);
  const ids = materials.map((item) => item._id);
  const batches = ids.length
    ? await models.RawMaterialBatch.find({
        materialId: { $in: ids },
        remainingQuantitySmall: { $gt: 0 }
      })
        .sort({ salePriority: 1, _id: 1 })
        .lean()
    : [];

  // INV-C04: Optimize calculation from O(M * B) to O(M + B) using Hash Map grouping
  const batchesByMaterial = new Map();
  for (const batch of batches) {
    const mId = String(batch.materialId);
    if (!batchesByMaterial.has(mId)) batchesByMaterial.set(mId, []);
    batchesByMaterial.get(mId).push(batch);
  }

  const rows = materials.map((material) => {
    const owned = batchesByMaterial.get(String(material._id)) || [];
    const stockSmall = owned.reduce((sum, batch) => add(sum, batch.remainingQuantitySmall), '0');
    return {
      ...toMaterialDto(material),
      stockSmall: toApiString(stockSmall),
      stockLarge: toApiString(divide(stockSmall, material.conversionFactor, 6)),
      lastPurchasePrice:
        material.referenceLargeUnitPrice?.toString() ??
        [...owned]
          .sort(
            (a, b) =>
              String(b.receivedOn).localeCompare(String(a.receivedOn)) ||
              new Date(b.recordedAt ?? 0) - new Date(a.recordedAt ?? 0)
          )[0]
          ?.purchaseLargeUnitPrice?.toString() ??
        null,
      nextExpiry: owned.map((batch) => batch.expiryOn).filter(Boolean).sort()[0] ?? null
    };
  });
  const warningSummary = context.warningsPort?.getSummary
    ? await context.warningsPort.getSummary({
        ...context,
        warningModels: models,
        includeDrawerWarnings: false
      })
    : null;
  return {
    summary: {
      materials: totalItems,
      lowStock: warningSummary?.counts?.lowStock ?? null,
      expiring: warningSummary?.counts?.expiring ?? null,
      expired: warningSummary?.counts?.expired ?? null,
      dataQuality: warningSummary?.dataQuality ?? 'UNAVAILABLE'
    },
    filters: { suppliers, units: units.map(toUnitDto) },
    materials: rows,
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { name: 1 } })
  };
}

export async function getRawMaterialDetails(id, includes = [], context = {}) {
  const models = context.models ?? { RawMaterial, RawMaterialBatch, InventoryMovement };
  const material = await models.RawMaterial.findById(id).lean();
  if (!material)
    throw new ApiError({
      code: 'MATERIAL_NOT_FOUND',
      status: 404,
      messageAr: 'المادة الخام غير موجودة'
    });

  // INV-C11: Calculate total stock and value over all active batches (not truncated by limit 10)
  const allBatches = await models.RawMaterialBatch.find({ materialId: id })
    .sort({ salePriority: 1, _id: 1 })
    .lean();
  const stockSmall = allBatches.reduce((sum, batch) => add(sum, batch.remainingQuantitySmall), '0');
  const stockSmallApi = toApiString(stockSmall);
  const stockLargeApi = toApiString(divide(stockSmall, material.conversionFactor, 6));
  const nextExpiry =
    allBatches
      .filter((batch) => compare(batch.remainingQuantitySmall, 0) > 0)
      .map((batch) => batch.expiryOn)
      .filter(Boolean)
      .sort()[0] ?? null;
  // Same rule as the list screen: the reference price is rewritten on every
  // purchase receipt, and the newest batch is only a fallback.
  const lastPurchasePrice =
    material.referenceLargeUnitPrice?.toString() ??
    [...allBatches]
      .sort(
        (a, b) =>
          String(b.receivedOn).localeCompare(String(a.receivedOn)) ||
          new Date(b.recordedAt ?? 0) - new Date(a.recordedAt ?? 0)
      )[0]
      ?.purchaseLargeUnitPrice?.toString() ??
    null;
  const result = {
    material: {
      ...toMaterialDto(material),
      nextExpiry,
      lastPurchasePrice,
      stockSmall: stockSmallApi,
      stockLarge: stockLargeApi
    },
    stockSummary: {
      stockSmall: stockSmallApi,
      stockLarge: stockLargeApi,
      inventoryValue: toApiString(
        allBatches.reduce((sum, batch) => add(sum, batch.remainingInventoryValue), '0')
      )
    }
  };

  const batchesPage = Number(context.query?.batchesPage ?? 1);
  const batchesLimit = Number(context.query?.batchesLimit ?? 10);
  const batchesStart = (batchesPage - 1) * batchesLimit;
  const pagedBatches = allBatches.slice(batchesStart, batchesStart + batchesLimit);

  if (includes.includes('batches'))
    result.batches = {
      items: pagedBatches.map(batchDto),
      pageMeta: buildPageMeta({
        page: batchesPage,
        limit: batchesLimit,
        totalItems: allBatches.length,
        sort: { salePriority: 1 }
      })
    };
  if (includes.includes('movements')) {
    const movementsPage = Number(context.query?.movementsPage ?? 1);
    const movementsLimit = Number(context.query?.movementsLimit ?? 10);
    const skip = (movementsPage - 1) * movementsLimit;

    const totalMovements = typeof models.InventoryMovement?.countDocuments === 'function'
      ? await models.InventoryMovement.countDocuments({ materialId: id })
      : 0;

    const movementsQuery = models.InventoryMovement.find({ materialId: id })
      .sort({ recordedAt: -1, _id: -1 });
    if (typeof movementsQuery.skip === 'function') {
      movementsQuery.skip(skip).limit(movementsLimit);
    } else if (typeof movementsQuery.limit === 'function') {
      movementsQuery.limit(movementsLimit);
    }
    const movements = await movementsQuery.lean();

    result.movements = {
      items: movements.map(movementDto),
      pageMeta: buildPageMeta({
        page: movementsPage,
        limit: movementsLimit,
        totalItems: totalMovements || movements.length,
        sort: { recordedAt: -1 }
      })
    };
  }
  if (includes.includes('affectedProducts')) {
    if (!context.productsPort?.listByMaterial)
      throw new ApiError({
        code: 'PRODUCTS_SERVICE_UNAVAILABLE',
        status: 503,
        messageAr: 'خدمة المنتجات غير متاحة حاليًا',
        retryable: true
      });
    result.affectedProducts = await context.productsPort.listByMaterial(
      id,
      { page: 1, limit: 10 },
      context
    );
  }
  return result;
}

export async function listWithdrawals(filters = {}, context = {}) {
  const model = context.models?.InventoryMovement ?? InventoryMovement;
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const match = {
    kind: 'WITHDRAWAL',
    ...(filters.materialId ? { materialId: filters.materialId } : {}),
    ...(filters.supplierId ? { 'supplierSnapshot.id': String(filters.supplierId) } : {})
  };
  if (filters.from || filters.to)
    match.occurredOn = {
      ...(filters.from ? { $gte: filters.from } : {}),
      ...(filters.to ? { $lte: filters.to } : {})
    };
  const [items, totalItems] = await Promise.all([
    model.find(match).sort({ recordedAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    model.countDocuments(match)
  ]);
  return {
    items: items.map(movementDto),
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { recordedAt: -1 } })
  };
}

export async function listMaterialsBySupplier(supplierId, filters = {}, context = {}) {
  const model = context.inventoryModels?.RawMaterial ?? RawMaterial;
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const match = {
    $or: [{ supplierId }, { suppliers: supplierId }],
    status: { $ne: 'ARCHIVED' },
    isArchived: { $ne: true }
  };
  const [items, totalItems] = await Promise.all([
    model.find(match).sort({ name: 1, _id: 1 }).skip(skip).limit(limit).lean(),
    model.countDocuments(match)
  ]);
  return {
    items: items.map(toMaterialDto),
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { name: 1, _id: 1 } })
  };
}

export { batchDto, movementDto };
