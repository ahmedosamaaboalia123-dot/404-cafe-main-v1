import { ApiError } from '../../platform/http/api-error.js';
import { add, multiply, toApiString } from '../../platform/database/decimal.js';
import { restoreAllocations } from '../inventory/inventory.public-service.js';
import { PRODUCT_ARCHETYPES } from './product.constants.js';
import { applyPrepLossQuantity } from './product-domain.core.js';
import { recalculateAffectedProductsOnMaterialPriceChange } from './product-cost.service.js';
import {
  buildReverseBomDependencyGraph,
  getRecipeRevisionHistory,
  handleMaterialStockDepletion,
  notifyRecipeMaterialsUsed,
  swapEmergencyRecipeMaterial
} from './recipe.service.js';
import {
  createAddon,
  deleteAddon,
  toggleProductAvailability,
  updateAddon
} from './product.service.js';
import {
  Product,
  ProductAddon,
  ProductRecipe,
  ProductSize,
  ProductType
} from './product.models.js';
import {
  bumpMaterializedCatalogEpoch,
  clearCatalogL1Cache,
  getCatalogL1CacheStats,
  getMaterializedCatalogEpoch,
  searchVisibleProductsForAi
} from './catalog.queries.js';

const defaults = { Product, ProductAddon, ProductRecipe, ProductSize, ProductType };

const resolveItemLoss = (item = {}) => {
  if (item.lossPercent !== undefined && item.lossPercent !== null) {
    return Number(toApiString(item.lossPercent));
  }
  return Number(item.prepLossPercent ?? 0);
};

/**
 * PRD-F12 (XMOD-05): Evaluates batch expiry warnings for recipe materials at POS without blocking sales.
 */
export async function evaluateRecipeBatchExpiryWarnings(materialIds = [], context = {}) {
  const uniqueIds = [...new Set(materialIds.map(String).filter(Boolean))];
  if (!uniqueIds.length) return [];
  if (typeof context.inventoryPort?.getExpiryWarningsForMaterials === 'function') {
    return context.inventoryPort.getExpiryWarningsForMaterials(uniqueIds, context);
  }
  const batchModel = context.productModels?.RawMaterialBatch ?? context.inventoryModels?.RawMaterialBatch;
  if (!batchModel || typeof batchModel.find !== 'function') return [];
  const query = batchModel.find({
    materialId: { $in: uniqueIds },
    expiryOn: { $ne: null }
  });
  const batches = typeof query?.lean === 'function' ? await query.lean() : await query;
  const todayStr = (context.businessDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const warnings = [];
  for (const b of batches ?? []) {
    const rem = Number(toApiString(b.remainingQuantitySmall ?? '0'));
    if (rem <= 0 || !b.expiryOn) continue;
    const expStr = String(b.expiryOn).slice(0, 10);
    const expMs = Date.parse(`${expStr}T00:00:00Z`);
    if (!Number.isFinite(expMs)) continue;
    const daysUntilExpiry = Math.round((expMs - todayMs) / 86_400_000);
    if (daysUntilExpiry <= 7) {
      warnings.push({
        materialId: String(b.materialId),
        batchId: String(b._id),
        batchNumber: b.batchNumber ?? null,
        expiryOn: expStr,
        daysUntilExpiry,
        severity: daysUntilExpiry < 0 ? 'EXPIRED' : 'NEAR_EXPIRY'
      });
    }
  }
  return warnings;
}

/**
 * PRD-S01, PRD-F01, PRD-F12 & PRD-F24: Polymorphic snapshot contract supporting VARIANT_MATRIX, SIMPLE, and RETAIL products,
 * addon BOM ingredients, direct packaged retail material links, and non-blocking POS batch expiry warnings.
 */
export async function snapshotForOrder(input, context = {}) {
  const models = context.productModels ?? defaults;
  const [product, size] = await Promise.all([
    models.Product.findOne({
      _id: input.productId,
      status: 'ACTIVE',
      isVisibleInMenu: true,
      isDeleted: { $ne: true }
    }).lean(),
    models.ProductSize.findOne({
      _id: input.productSizeId,
      productId: input.productId,
      isActive: true,
      isDeleted: { $ne: true }
    }).lean()
  ]);
  if (!product || !size || product.isDeleted || size.isDeleted)
    throw new ApiError({
      code: 'PRODUCT_SELECTION_UNAVAILABLE',
      status: 409,
      messageAr: 'اختيار المنتج غير متاح حاليًا'
    });
  // PRP-F10 & PRD-F13: Block sales when product or size is 86'd (temporarily out of stock)
  if (product.isTemporarilyUnavailable || size.isTemporarilyUnavailable)
    throw new ApiError({
      code: 'PRODUCT_TEMPORARILY_UNAVAILABLE_86',
      status: 409,
      messageAr: product.unavailableReason || 'الصنف متوقف مؤقتاً لنفاد الكمية بالبار (86)'
    });
  const archetype = product.archetype ?? PRODUCT_ARCHETYPES.VARIANT_MATRIX;
  const type = size.typeId
    ? await models.ProductType.findOne({
        _id: size.typeId,
        productId: product._id,
        isActive: true,
        isDeleted: { $ne: true }
      }).lean()
    : { _id: product._id, name: 'عام', isDeleted: false };
  if (!type || type.isDeleted)
    throw new ApiError({
      code: 'PRODUCT_TYPE_UNAVAILABLE',
      status: 409,
      messageAr: 'نوع المنتج غير متاح'
    });
  const addonIds = [...new Set(input.addonIds ?? [])];
  if (addonIds.length !== (input.addonIds ?? []).length)
    throw new ApiError({
      code: 'DUPLICATE_PRODUCT_ADDON',
      status: 422,
      messageAr: 'الإضافة مكررة'
    });
  // PRD-S06: Scoped Addons Resolution Contract (supports PRODUCT, CATEGORY, and GLOBAL scopes)
  const addons = addonIds.length
    ? await models.ProductAddon.find({
        _id: { $in: addonIds },
        $or: [
          { productId: product._id },
          { scope: 'CATEGORY', categoryId: product.categoryId },
          { scope: 'GLOBAL' }
        ],
        isActive: true,
        isDeleted: { $ne: true }
      }).lean()
    : [];
  if (addons.length !== addonIds.length)
    throw new ApiError({
      code: 'PRODUCT_ADDON_UNAVAILABLE',
      status: 409,
      messageAr: 'إحدى الإضافات غير متاحة'
    });
  const recipe = await models.ProductRecipe.findOne({ productSizeId: size._id }).lean();
  const isRetail = archetype === PRODUCT_ARCHETYPES.RETAIL;
  const linkedMaterialId = size.linkedMaterialId ?? product.linkedMaterialId ?? null;
  const retailQty = size.linkedMaterialId
    ? toApiString(size.retailQuantitySmall ?? '1')
    : toApiString(product.retailQuantitySmall ?? '1');

  if (!recipe && !isRetail && !linkedMaterialId)
    throw new ApiError({
      code: 'PRODUCT_RECIPE_MISSING',
      status: 409,
      messageAr: 'وصفة الحجم غير مكتملة'
    });

  const baseIngredients = (recipe?.ingredients ?? []).map((item) => {
    const lossVal = resolveItemLoss(item);
    return {
      materialId: String(item.materialId),
      quantitySmall: applyPrepLossQuantity(item.quantitySmall, lossVal),
      baseQuantitySmall: toApiString(item.quantitySmall),
      lossPercent: String(lossVal),
      prepLossPercent: lossVal,
      materialName: item.materialNameSnapshot,
      unitName: item.unitNameSnapshot,
      source: 'SIZE_RECIPE'
    };
  });

  // PRD-F24: Direct packaged retail material link without dummy recipe
  if (!baseIngredients.length && linkedMaterialId) {
    baseIngredients.push({
      materialId: String(linkedMaterialId),
      quantitySmall: retailQty,
      baseQuantitySmall: retailQty,
      lossPercent: '0',
      prepLossPercent: 0,
      materialName: product.name,
      unitName: 'قطعة',
      source: 'RETAIL_PACKAGED'
    });
  }

  // PRD-F01 (XMOD-08): Merge addon BOM ingredients into the immutable snapshot
  const addonIngredients = [];
  for (const addon of addons) {
    for (const ing of addon.ingredients ?? []) {
      const lossVal = resolveItemLoss(ing);
      addonIngredients.push({
        materialId: String(ing.materialId),
        quantitySmall: applyPrepLossQuantity(ing.quantitySmall, lossVal),
        baseQuantitySmall: toApiString(ing.quantitySmall),
        lossPercent: String(lossVal),
        prepLossPercent: lossVal,
        materialName: ing.materialNameSnapshot,
        unitName: ing.unitNameSnapshot,
        addonId: String(addon._id),
        source: 'ADDON_RECIPE'
      });
    }
  }

  const combinedByMaterial = new Map();
  for (const item of [...baseIngredients, ...addonIngredients]) {
    const existing = combinedByMaterial.get(item.materialId);
    if (!existing) {
      combinedByMaterial.set(item.materialId, { ...item });
    } else {
      existing.quantitySmall = add(existing.quantitySmall, item.quantitySmall);
      existing.baseQuantitySmall = add(existing.baseQuantitySmall, item.baseQuantitySmall);
    }
  }
  const mergedRecipe = [...combinedByMaterial.values()];

  // PRD-F12: Non-blocking batch expiry warnings at POS
  const expiryWarnings = await evaluateRecipeBatchExpiryWarnings(
    mergedRecipe.map((i) => i.materialId),
    context
  );

  return {
    archetype,
    requiresInventoryDeduction: mergedRecipe.length > 0,
    hasExpiryWarning: expiryWarnings.length > 0,
    expiryWarnings,
    product: {
      id: String(product._id),
      name: product.name,
      archetype,
      sku: product.sku ?? null,
      barcode: product.barcode ?? null,
      linkedMaterialId: linkedMaterialId ? String(linkedMaterialId) : null
    },
    type: { id: String(type._id), name: type.name },
    size: {
      id: String(size._id),
      name: size.name,
      sku: size.sku ?? null,
      barcode: size.barcode ?? null
    },
    unitSellingPrice: toApiString(size.sellingPrice),
    addons: addons.map((item) => ({
      id: String(item._id),
      scope: item.scope ?? 'PRODUCT',
      productId: item.productId ? String(item.productId) : null,
      categoryId: item.categoryId ? String(item.categoryId) : null,
      name: item.name,
      price: toApiString(item.sellingPrice),
      ingredients: (item.ingredients ?? []).map((ing) => ({
        materialId: String(ing.materialId),
        quantitySmall: applyPrepLossQuantity(ing.quantitySmall, resolveItemLoss(ing)),
        materialName: ing.materialNameSnapshot,
        unitName: ing.unitNameSnapshot
      }))
    })),
    recipe: mergedRecipe,
    addonIngredients,
    recipeVersion: recipe?.version ?? 0
  };
}

/**
 * PRD-S07: Build an immutable recipe restitution plan from the historical orderSnapshot
 * so voiding or returning an order restores the exact quantities captured at order time,
 * even if the live product recipe was edited afterwards.
 */
export function buildImmutableRecipeRestitutionPlan(orderSnapshot = null, orderQuantity = '1') {
  const recipeItems = orderSnapshot?.recipe ?? [];
  const recipeVersion = orderSnapshot?.recipeVersion ?? 0;
  return recipeItems.map((item) => ({
    materialId: String(item.materialId),
    restoredQuantitySmall: toApiString(multiply(String(item.quantitySmall), String(orderQuantity))),
    unitQuantitySmall: String(item.quantitySmall),
    source: item.source ?? 'SIZE_RECIPE',
    recipeVersion
  }));
}

/**
 * PRD-F23 & PRD-S07: Atomic restitution of recipe + addon inventory allocations when an order/item is voided or returned.
 */
export async function restoreOrderRecipeAllocations(
  { allocationIds = [], orderSnapshot = null, orderQuantity = '1', reason = 'إلغاء طلب' } = {},
  context = {}
) {
  const restorer = context.inventoryPort?.restoreAllocations ?? restoreAllocations;
  const restored = allocationIds.length
    ? await restorer(allocationIds, reason, context)
    : [];
  const immutablePlan = buildImmutableRecipeRestitutionPlan(orderSnapshot, orderQuantity);
  const expectedRestitution = immutablePlan.map(({ materialId, restoredQuantitySmall }) => ({
    materialId,
    restoredQuantitySmall
  }));
  return {
    restoredCount: restored.length,
    restoredAllocations: restored,
    expectedRestitution,
    immutablePlan,
    recipeVersion: orderSnapshot?.recipeVersion ?? 0
  };
}

export {
  searchVisibleProductsForAi,
  bumpMaterializedCatalogEpoch,
  clearCatalogL1Cache,
  getCatalogL1CacheStats,
  getMaterializedCatalogEpoch,
  recalculateAffectedProductsOnMaterialPriceChange,
  buildReverseBomDependencyGraph,
  getRecipeRevisionHistory,
  handleMaterialStockDepletion,
  notifyRecipeMaterialsUsed,
  swapEmergencyRecipeMaterial,
  toggleProductAvailability,
  createAddon as createCentralAddon,
  updateAddon as updateCentralAddon,
  deleteAddon as deleteCentralAddon
};
export {
  getCentralAddons as listCentralAddons,
  listProductsByMaterial,
  hasActiveRecipesUsingMaterial,
  assertMaterialNotUsedInRecipes
} from './product.queries.js';
