import { add, compare, toApiString, toDecimal128 } from '../../platform/database/decimal.js';
import { ApiError } from '../../platform/http/api-error.js';
import { RawMaterial, RawMaterialBatch } from '../inventory/inventory.models.js';
import { simulateRecipeRequirements } from '../inventory/inventory.service.js';
import {
  applyPrepLossQuantity,
  computeProductMarginAndProfit,
  evaluateReferenceRecipeCost
} from './product-domain.core.js';
import { Product, ProductAddon, ProductRecipe, ProductSize } from './product.models.js';

const resolveIngredientLoss = (ing = {}) => {
  if (ing.lossPercent !== undefined && ing.lossPercent !== null) {
    return Number(toApiString(ing.lossPercent));
  }
  return Number(ing.prepLossPercent ?? 0);
};

/**
 * PRD-D16: Batch-fetch all available inventory batches for a set of materialIds in a single query
 * to eliminate N+1 batch queries across multiple product sizes.
 */
export async function prefetchBatchesByMaterial(materialIds = [], context = {}) {
  if (context.prefetchedBatchesByMaterial instanceof Map) {
    return context.prefetchedBatchesByMaterial;
  }
  const uniqueIds = [...new Set(materialIds.map(String).filter(Boolean))];
  const map = new Map();
  if (!uniqueIds.length) return map;

  const batchModel =
    context.productModels?.RawMaterialBatch ??
    context.models?.RawMaterialBatch ??
    RawMaterialBatch;
  if (!batchModel || typeof batchModel.find !== 'function') return null;

  const query = batchModel.find({
    materialId: { $in: uniqueIds },
    remainingQuantitySmall: { $gt: toDecimal128('0') }
  });
  const sorted = typeof query?.sort === 'function' ? query.sort({ salePriority: 1, _id: 1 }) : query;
  const batches = typeof sorted?.lean === 'function' ? await sorted.lean() : await sorted;

  for (const batch of batches ?? []) {
    const mId = String(batch.materialId);
    if (!map.has(mId)) map.set(mId, []);
    map.get(mId).push(batch);
  }
  return map;
}

export async function calculateExpectedProductCost(sizeId, addonIds = [], context = {}) {
  const models = context.productModels ?? {
    Product,
    ProductAddon,
    ProductRecipe,
    ProductSize,
    RawMaterial,
    RawMaterialBatch
  };
  const [size, recipe] = await Promise.all([
    context.prefetchedSize !== undefined
      ? context.prefetchedSize
      : models.ProductSize.findById(sizeId).lean(),
    context.prefetchedRecipe !== undefined
      ? context.prefetchedRecipe
      : models.ProductRecipe.findOne({ productSizeId: sizeId, isDeleted: { $ne: true } }).lean()
  ]);
  if (!size)
    throw new ApiError({ code: 'SIZE_NOT_FOUND', status: 404, messageAr: 'الحجم غير موجود' });

  // PRD-F01 (XMOD-08): Resolve addon ingredients and addon selling prices when addonIds are passed
  let addonIngredients = [];
  let addonsSellingTotal = '0';
  if (addonIds.length) {
    const addons =
      typeof models.ProductAddon?.find === 'function'
        ? await models.ProductAddon.find({
            _id: { $in: addonIds },
            isDeleted: { $ne: true }
          }).lean()
        : [];
    for (const addon of addons) {
      addonsSellingTotal = add(addonsSellingTotal, toApiString(addon.sellingPrice ?? '0'));
      if (Array.isArray(addon.ingredients) && addon.ingredients.length > 0) {
        addonIngredients.push(...addon.ingredients);
      }
    }
    if (!addons.length || addons.some((a) => !a.ingredients?.length)) {
      throw new ApiError({
        code: 'ADDON_RECIPE_NOT_SUPPORTED',
        status: 422,
        messageAr: 'إحدى الإضافات المختارة بلا وصفة مخزون مرتبطة'
      });
    }
  }

  // PRD-F24: Support direct packaged raw material link on size or product when no BOM recipe exists
  let baseIngredients = recipe?.ingredients ?? [];
  if (!baseIngredients.length) {
    let linkedMatId = size.linkedMaterialId ?? null;
    let retailQty = size.retailQuantitySmall ? toApiString(size.retailQuantitySmall) : '1';
    if (!linkedMatId && size.productId && typeof models.Product?.findById === 'function') {
      const prod =
        context.prefetchedProduct !== undefined
          ? context.prefetchedProduct
          : await (async () => {
              const prodQuery = models.Product.findById(size.productId);
              return typeof prodQuery?.lean === 'function'
                ? await prodQuery.lean()
                : await prodQuery;
            })();
      if (prod?.linkedMaterialId) {
        linkedMatId = prod.linkedMaterialId;
        retailQty = prod.retailQuantitySmall ? toApiString(prod.retailQuantitySmall) : '1';
      }
    }
    if (linkedMatId) {
      baseIngredients = [
        {
          materialId: linkedMatId,
          quantitySmall: retailQty,
          lossPercent: '0',
          prepLossPercent: 0
        }
      ];
    }
  }

  const combinedIngredients = [...baseIngredients, ...addonIngredients];
  if (!combinedIngredients.length)
    return {
      available: false,
      cost: null,
      profit: null,
      margin: null,
      costCompleteness: 'MISSING_RECIPE',
      costSource: 'NONE',
      simulatedAllocations: []
    };

  const mergedRequirementsMap = new Map();
  for (const ing of combinedIngredients) {
    const key = String(ing.materialId);
    const grossQty = applyPrepLossQuantity(ing.quantitySmall, resolveIngredientLoss(ing));
    const prev = mergedRequirementsMap.get(key);
    mergedRequirementsMap.set(key, {
      materialId: ing.materialId,
      quantitySmall: prev ? add(prev.quantitySmall, grossQty) : grossQty
    });
  }
  const mergedRequirements = [...mergedRequirementsMap.values()];
  const effectiveSellingPrice = add(toApiString(size.sellingPrice ?? '0'), addonsSellingTotal);

  try {
    const simulate = context.inventoryPort?.simulate ?? simulateRecipeRequirements;
    const allocations = await simulate(mergedRequirements, context);
    const totalCost = allocations.reduce((sum, item) => add(sum, item.inventoryValue), '0');
    const { cost, profit, margin } = computeProductMarginAndProfit(
      effectiveSellingPrice,
      totalCost
    );
    return {
      available: true,
      cost,
      profit,
      margin,
      costCompleteness: 'COMPLETE',
      costSource: 'FIFO_BATCH',
      simulatedAllocations: allocations
    };
  } catch (error) {
    if (error.code !== 'INSUFFICIENT_STOCK') throw error;

    // PRD-F05: Reference price fallback when stock batches are depleted
    let materialsMap = context.prefetchedMaterialsMap ?? null;
    if (!materialsMap) {
      const matIds = combinedIngredients.map((i) => i.materialId);
      if (context.inventoryPort?.findMaterialsByIds) {
        const mats = await context.inventoryPort.findMaterialsByIds(matIds, context);
        materialsMap = new Map((mats ?? []).map((m) => [String(m._id ?? m.id), m]));
      } else if (models.RawMaterial?.find) {
        const query = models.RawMaterial.find({ _id: { $in: matIds } });
        const mats = typeof query.lean === 'function' ? await query.lean() : await query;
        materialsMap = new Map((mats ?? []).map((m) => [String(m._id ?? m.id), m]));
      }
    }

    if (materialsMap && materialsMap.size > 0) {
      const normalizedForFallback = combinedIngredients.map((i) => ({
        ...i,
        prepLossPercent: resolveIngredientLoss(i)
      }));
      const fallback = evaluateReferenceRecipeCost(normalizedForFallback, materialsMap);
      if (fallback.complete) {
        const { cost, profit, margin } = computeProductMarginAndProfit(
          effectiveSellingPrice,
          fallback.cost
        );
        return {
          available: false,
          cost,
          profit,
          margin,
          costCompleteness: 'REFERENCE_FALLBACK',
          costSource: 'REFERENCE_FALLBACK',
          simulatedAllocations: fallback.simulatedAllocations
        };
      }
    }

    return {
      available: false,
      cost: null,
      profit: null,
      margin: null,
      costCompleteness: 'INSUFFICIENT_STOCK',
      costSource: 'NONE',
      simulatedAllocations: []
    };
  }
}

/**
 * PRD-S11: Reactive Margin & Cost Engine.
 * Recalculates expected costs, profits, and margins for all active sizes using a raw material
 * when its purchase price or reference price changes, emitting margin alerts when thresholds are breached.
 */
export async function recalculateAffectedProductsOnMaterialPriceChange(
  materialId,
  options = {},
  context = {}
) {
  const models = context.productModels ?? {
    Product,
    ProductAddon,
    ProductRecipe,
    ProductSize,
    RawMaterial,
    RawMaterialBatch
  };
  const minMarginThreshold = Number(options.minMarginThresholdPercent ?? 25);

  const [recipes, retailSizes] = await Promise.all([
    typeof models.ProductRecipe?.find === 'function'
      ? models.ProductRecipe.find({
          'ingredients.materialId': materialId,
          isDeleted: { $ne: true }
        }).lean()
      : [],
    typeof models.ProductSize?.find === 'function'
      ? models.ProductSize.find({
          linkedMaterialId: materialId,
          isDeleted: { $ne: true }
        }).lean()
      : []
  ]);

  const sizeIds = [
    ...new Set([
      ...(recipes ?? []).map((r) => String(r.productSizeId)),
      ...(retailSizes ?? []).map((s) => String(s._id))
    ])
  ];
  if (!sizeIds.length) {
    return {
      materialId: String(materialId),
      evaluatedSizesCount: 0,
      alertsCount: 0,
      sizes: [],
      alerts: []
    };
  }

  const sizes =
    typeof models.ProductSize?.find === 'function'
      ? (
          await models.ProductSize.find({
            _id: { $in: sizeIds },
            isDeleted: { $ne: true }
          }).lean()
        ).filter((s) => !s.isDeleted)
      : [];

  const recipeBySizeId = new Map((recipes ?? []).map((r) => [String(r.productSizeId), r]));
  const allMaterialIds = [
    ...new Set([
      String(materialId),
      ...(recipes ?? []).flatMap((r) => (r.ingredients ?? []).map((i) => String(i.materialId))),
      ...sizes.map((s) => (s.linkedMaterialId ? String(s.linkedMaterialId) : null)).filter(Boolean)
    ])
  ];

  const materials =
    allMaterialIds.length && typeof models.RawMaterial?.find === 'function'
      ? await (async () => {
          const q = models.RawMaterial.find({ _id: { $in: allMaterialIds } });
          return typeof q?.lean === 'function' ? await q.lean() : await q;
        })()
      : [];
  const materialsMap = new Map((materials ?? []).map((m) => [String(m._id), m]));

  const prefetchedBatchesByMaterial = !context.inventoryPort?.simulate
    ? await prefetchBatchesByMaterial(allMaterialIds, { ...context, productModels: models })
    : undefined;

  const evaluatedSizes = await Promise.all(
    sizes.map(async (size) => {
      const recipe = recipeBySizeId.get(String(size._id)) ?? null;
      const preview = await calculateExpectedProductCost(size._id, [], {
        ...context,
        productModels: models,
        prefetchedSize: size,
        prefetchedRecipe: recipe,
        prefetchedMaterialsMap: materialsMap,
        ...(prefetchedBatchesByMaterial instanceof Map ? { prefetchedBatchesByMaterial } : {})
      });
      const hasCost = preview.cost !== null && preview.margin !== null && preview.profit !== null;
      const isNegativeProfit = hasCost && compare(preview.profit, '0') < 0;
      const isLowMargin = hasCost && Number(preview.margin) < minMarginThreshold;
      const marginAlert = isNegativeProfit || isLowMargin;
      const alertSeverity = isNegativeProfit
        ? 'CRITICAL_LOSS'
        : isLowMargin
          ? 'LOW_MARGIN'
          : 'OK';

      return {
        sizeId: String(size._id),
        productId: String(size.productId),
        sizeName: size.name,
        sellingPrice: toApiString(size.sellingPrice ?? '0'),
        cost: preview.cost,
        profit: preview.profit,
        margin: preview.margin,
        costSource: preview.costSource,
        marginAlert,
        alertSeverity
      };
    })
  );

  const alerts = evaluatedSizes.filter((item) => item.marginAlert);
  const result = {
    materialId: String(materialId),
    evaluatedSizesCount: evaluatedSizes.length,
    alertsCount: alerts.length,
    sizes: evaluatedSizes,
    alerts
  };

  const outboxEmit = context.outboxPort?.enqueue ?? context.outboxPort?.publish;
  if (typeof outboxEmit === 'function') {
    await outboxEmit(
      {
        eventName: 'products.margins.recalculated',
        module: 'PRODUCTS',
        payload: result,
        actorId: context.actorId ?? null,
        occurredAt: new Date()
      },
      context
    );
    if (alerts.length > 0) {
      await outboxEmit(
        {
          eventName: 'products.margin.alert',
          module: 'PRODUCTS',
          payload: {
            materialId: String(materialId),
            alertsCount: alerts.length,
            alerts
          },
          actorId: context.actorId ?? null,
          occurredAt: new Date()
        },
        context
      );
    }
  }
  const realtimeEmit = context.realtime?.emit ?? context.io?.emit;
  if (typeof realtimeEmit === 'function') {
    realtimeEmit.call(context.realtime ?? context.io, 'products.margins.recalculated', result);
    if (alerts.length > 0) {
      realtimeEmit.call(context.realtime ?? context.io, 'products.margin.alert', {
        materialId: String(materialId),
        alertsCount: alerts.length,
        alerts
      });
    }
  }

  return result;
}
