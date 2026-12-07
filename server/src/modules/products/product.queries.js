import { compare, toApiString } from '../../platform/database/decimal.js';
import { buildPageMeta, buildSkipLimit, parsePage } from '../../platform/database/pagination.js';
import { ApiError } from '../../platform/http/api-error.js';
import { normalizeName } from '../../shared/utils/normalize-name.js';
import { queryTopSellingOrderProducts } from '../orders/order.public-service.js';
import {
  calculateExpectedProductCost,
  prefetchBatchesByMaterial
} from './product-cost.service.js';
import { evaluateRecipeBatchExpiryWarnings } from './product.public-service.js';
import { RawMaterial, MeasurementUnit } from '../inventory/inventory.models.js';
import { PRODUCT_STATUS_VALUES } from './product.constants.js';
import {
  Product,
  ProductAddon,
  ProductCategory,
  ProductRecipe,
  ProductSize,
  ProductType
} from './product.models.js';
import { addonDto, productDto, sizeDto, typeDto } from './product.service.js';
import { recipeDto } from './recipe.service.js';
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
const safeRegex = (v) => normalizeName(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function getProductsScreen(filters = {}, context = {}) {
  const m = context.productModels ?? defaults;
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  // PRD-C05: Use indexed normalizedName instead of unanchored name regex
  const searchPattern = filters.search ? safeRegex(filters.search) : '';
  const match = {
    isDeleted: { $ne: true },
    ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.visible ? { isVisibleInMenu: filters.visible === 'true' } : {}),
    ...(filters.unavailable
      ? { isTemporarilyUnavailable: filters.unavailable === 'true' ? true : { $ne: true } }
      : {}),
    ...(searchPattern ? { normalizedName: { $regex: searchPattern } } : {})
  };
  const [items, totalItems, categories, summary] = await Promise.all([
    m.Product.find(match).sort({ name: 1, _id: 1 }).skip(skip).limit(limit).lean(),
    m.Product.countDocuments(match),
    m.ProductCategory.find({ isDeleted: { $ne: true } }).sort({ sortOrder: 1, _id: 1 }).lean(),
    m.Product.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ])
  ]);

  // PRD-U02: Batch-fetch sizes for the page items to expose sizesCount, minPrice, maxPrice, and firstBarcode
  const productIds = items.map((p) => p._id);
  const pageSizes =
    productIds.length && typeof m.ProductSize?.find === 'function'
      ? (
          await m.ProductSize.find({
            productId: { $in: productIds },
            isDeleted: { $ne: true }
          }).lean()
        ).filter((s) => !s.isDeleted)
      : [];

  const sizesByProduct = new Map();
  for (const s of pageSizes) {
    const pid = String(s.productId);
    const list = sizesByProduct.get(pid) ?? [];
    list.push(s);
    sizesByProduct.set(pid, list);
  }

  // PRD-U12: Batch-fetch recipes for page sizes to compute Recipe Stock Health Badge (stockHealth)
  const pageSizeIds = pageSizes.map((s) => s._id);
  const pageRecipes =
    pageSizeIds.length && typeof m.ProductRecipe?.find === 'function'
      ? await m.ProductRecipe.find({
          productSizeId: { $in: pageSizeIds },
          isDeleted: { $ne: true }
        }).lean()
      : [];
  const recipeBySizeId = new Map(pageRecipes.map((r) => [String(r.productSizeId), r]));
  const recipeMaterialIds = [
    ...new Set(
      pageRecipes.flatMap((r) => (r.ingredients ?? []).map((i) => String(i.materialId)))
    )
  ];
  const expiryWarnings = recipeMaterialIds.length
    ? await evaluateRecipeBatchExpiryWarnings(recipeMaterialIds, { ...context, productModels: m })
    : [];
  const expiryMaterialSet = new Set(expiryWarnings.map((w) => String(w.materialId)));

  const summaryMap = Object.fromEntries(summary.map((v) => [String(v._id).toLowerCase(), v.count]));
  const activeCount = Number(summaryMap.active ?? 0);
  const inactiveCount = Number(summaryMap.inactive ?? 0);
  const visibleCount = items.filter((p) => p.isVisibleInMenu).length;
  const unavailableCount = items.filter((p) => p.isTemporarilyUnavailable).length;

  return {
    summary: {
      ...summaryMap,
      active: activeCount,
      inactive: inactiveCount,
      total: activeCount + inactiveCount,
      visibleInPage: visibleCount,
      unavailableInPage: unavailableCount,
      categoriesCount: categories.filter((c) => c.isActive !== false).length
    },
    filters: {
      categories: categories.map((v) => ({
        id: String(v._id),
        name: v.name,
        description: v.description ?? '',
        sortOrder: Number(v.sortOrder ?? 0),
        isActive: v.isActive !== false,
        version: Number(v.version ?? 0)
      })),
      statuses: PRODUCT_STATUS_VALUES
    },
    products: items.map((item) => {
      const dto = productDto(item);
      const pSizes = sizesByProduct.get(dto.id) ?? [];
      const prices = pSizes
        .map((s) => toApiString(s.sellingPrice ?? '0'))
        .filter((p) => p !== null)
        .sort((a, b) => compare(a, b));
      const firstSizeBarcode = pSizes.find((s) => s.barcode)?.barcode ?? null;
      const firstSizeSku = pSizes.find((s) => s.sku)?.sku ?? null;

      // PRD-U12 & PRD-F13: Compute Recipe Stock Health Badge per product (prioritizing 86'd state)
      let stockHealth = 'NO_SIZES';
      if (item.isTemporarilyUnavailable) {
        stockHealth = 'TEMPORARILY_UNAVAILABLE_86';
      } else if (pSizes.length > 0) {
        const sizeRecipes = pSizes
          .map((s) => recipeBySizeId.get(String(s._id)))
          .filter(Boolean);
        const hasLinkedRetail = Boolean(
          item.linkedMaterialId || pSizes.some((s) => s.linkedMaterialId)
        );
        if (sizeRecipes.length === 0 && !hasLinkedRetail && item.archetype !== 'RETAIL') {
          stockHealth = 'MISSING_RECIPE';
        } else {
          const usedMatIds = sizeRecipes.flatMap((r) =>
            (r.ingredients ?? []).map((i) => String(i.materialId))
          );
          if (usedMatIds.some((mid) => expiryMaterialSet.has(mid))) {
            stockHealth = 'NEAR_EXPIRY';
          } else if (sizeRecipes.length < pSizes.length && !hasLinkedRetail && item.archetype !== 'RETAIL') {
            stockHealth = 'PARTIAL_RECIPE';
          } else {
            stockHealth = 'HEALTHY';
          }
        }
      }

      return {
        ...dto,
        barcode: dto.barcode ?? firstSizeBarcode,
        sku: dto.sku ?? firstSizeSku,
        sizesCount: pSizes.length,
        minPrice: prices[0] ?? null,
        maxPrice: prices[prices.length - 1] ?? null,
        stockHealth
      };
    }),
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { name: 1 } })
  };
}

/**
 * PRD-U10: List central (GLOBAL / CATEGORY) or product addons with category lookup.
 */
export async function getCentralAddons(filters = {}, context = {}) {
  const m = context.productModels ?? defaults;
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const match = {
    isDeleted: { $ne: true },
    scope: filters.scope ? filters.scope : { $in: ['GLOBAL', 'CATEGORY'] },
    ...(filters.categoryId ? { categoryId: filters.categoryId } : {})
  };
  const [addons, totalItems, categories] = await Promise.all([
    m.ProductAddon.find(match).sort({ sortOrder: 1, _id: 1 }).skip(skip).limit(limit).lean(),
    m.ProductAddon.countDocuments
      ? m.ProductAddon.countDocuments(match)
      : Promise.resolve(0),
    m.ProductCategory.find({ isDeleted: { $ne: true } }).sort({ sortOrder: 1, _id: 1 }).lean()
  ]);
  return {
    addons: addons.filter((a) => !a.isDeleted).map(addonDto),
    categories: categories.map((c) => ({
      id: String(c._id),
      name: c.name,
      isActive: c.isActive !== false
    })),
    pageMeta: buildPageMeta({
      page,
      limit,
      totalItems: totalItems || addons.length,
      sort: { sortOrder: 1 }
    })
  };
}

export async function getProductDetails(id, context = {}) {
  const m = context.productModels ?? defaults;
  const product = await m.Product.findById(id).lean();
  if (!product || product.isDeleted)
    throw new ApiError({ code: 'PRODUCT_NOT_FOUND', status: 404, messageAr: 'المنتج غير موجود' });

  // PRD-C03: Batch load types, sizes, and addons without redundant distinct() or N+1 per-size queries
  const [rawTypes, rawSizes, rawAddons] = await Promise.all([
    m.ProductType.find({ productId: id, isDeleted: { $ne: true } })
      .sort({ sortOrder: 1, _id: 1 })
      .lean(),
    m.ProductSize.find({ productId: id, isDeleted: { $ne: true } })
      .sort({ sortOrder: 1, _id: 1 })
      .lean(),
    m.ProductAddon.find({
      $or: [
        { productId: id },
        { scope: 'CATEGORY', categoryId: product.categoryId },
        { scope: 'GLOBAL' }
      ],
      isDeleted: { $ne: true }
    })
      .sort({ sortOrder: 1, _id: 1 })
      .lean()
  ]);
  const types = rawTypes.filter((t) => !t.isDeleted);
  const sizes = rawSizes.filter((s) => !s.isDeleted);
  const addons = rawAddons.filter((a) => !a.isDeleted);
  const sizeIds = sizes.map((s) => s._id);
  const recipes = sizeIds.length
    ? await m.ProductRecipe.find({
        productSizeId: { $in: sizeIds },
        isDeleted: { $ne: true }
      }).lean()
    : [];

  const recipeBySizeId = new Map(recipes.map((r) => [String(r.productSizeId), r]));
  const materialIds = [
    ...new Set([
      ...types.flatMap((type) => (type.allowedMaterialIds ?? []).map(String)),
      ...recipes.flatMap((r) => (r.ingredients ?? []).map((i) => String(i.materialId)))
    ])
  ];
  const materials = materialIds.length
    ? context.inventoryPort?.findMaterialsByIds
      ? await context.inventoryPort.findMaterialsByIds(materialIds, context)
      : await m.RawMaterial.find({ _id: { $in: materialIds } }).lean()
    : [];
  const smallUnitIds = [...new Set(materials.map((mat) => mat.smallUnitId).filter(Boolean))];
  const smallUnits = smallUnitIds.length
    ? context.inventoryPort?.findUnitsByIds
      ? await context.inventoryPort.findUnitsByIds(smallUnitIds, context)
      : await m.MeasurementUnit.find({ _id: { $in: smallUnitIds } }).lean()
    : [];
  const materialMap = new Map(materials.map((item) => [String(item._id), item]));
  const unitMap = new Map(smallUnits.map((unit) => [String(unit._id), unit]));

  const expiryWarnings = materialIds.length
    ? await evaluateRecipeBatchExpiryWarnings(materialIds, { ...context, productModels: m })
    : [];
  const expiryByMaterial = new Map();
  for (const w of expiryWarnings) {
    const list = expiryByMaterial.get(String(w.materialId)) ?? [];
    list.push(w);
    expiryByMaterial.set(String(w.materialId), list);
  }

  // PRD-D16: Prefetch all inventory batches for all recipe materials in a single batched query
  const prefetchedBatchesByMaterial =
    materialIds.length && !context.inventoryPort?.simulate
      ? await prefetchBatchesByMaterial(materialIds, { ...context, productModels: m })
      : undefined;

  const costPreview = await Promise.all(
    sizes.map(async (size) => {
      const recipe = recipeBySizeId.get(String(size._id)) ?? null;
      const preview = await calculateExpectedProductCost(size._id, [], {
        ...context,
        productModels: m,
        prefetchedProduct: product,
        prefetchedSize: size,
        prefetchedRecipe: recipe,
        prefetchedMaterialsMap: materialMap,
        ...(prefetchedBatchesByMaterial instanceof Map ? { prefetchedBatchesByMaterial } : {})
      });
      const sizeWarnings = (recipe?.ingredients ?? []).flatMap(
        (ing) => expiryByMaterial.get(String(ing.materialId)) ?? []
      );
      const stockHealth = !preview.available
        ? preview.costCompleteness === 'MISSING_RECIPE'
          ? 'MISSING_RECIPE'
          : 'INSUFFICIENT_STOCK'
        : sizeWarnings.length > 0
          ? 'NEAR_EXPIRY'
          : 'HEALTHY';
      return {
        sizeId: String(size._id),
        ...preview,
        stockHealth,
        expiryWarnings: sizeWarnings
      };
    })
  );

  return {
    product: productDto(product),
    types: types.map((type) => {
      const dto = typeDto(type);
      return {
        ...dto,
        allowedMaterials: (type.allowedMaterialIds ?? []).map((materialId) => {
          const material = materialMap.get(String(materialId));
          const unit = material ? unitMap.get(String(material.smallUnitId)) : null;
          return {
            id: String(materialId),
            name: material?.name ?? null,
            referenceLargeUnitPrice: material?.referenceLargeUnitPrice
              ? toApiString(material.referenceLargeUnitPrice)
              : null,
            conversionFactor: material ? toApiString(material.conversionFactor) : null,
            smallUnitName: unit?.nameAr ?? null
          };
        })
      };
    }),
    sizes: sizes.map(sizeDto),
    recipes: recipes.map(recipeDto),
    addons: addons.map(addonDto),
    costPreview
  };
}

/**
 * PRD-D12: Includes .skip(skip) on Product.find so paginated material usage lookups never return page 1 repeatedly.
 */
export async function listProductsByMaterial(materialId, filters = {}, context = {}) {
  const m = context.productModels ?? defaults;
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const recipes = await m.ProductRecipe.find({
    'ingredients.materialId': materialId,
    isDeleted: { $ne: true }
  }).lean();
  const sizeIds = recipes.map((r) => r.productSizeId);
  const sizes = (
    await m.ProductSize.find({ _id: { $in: sizeIds }, isDeleted: { $ne: true } }).lean()
  ).filter((s) => !s.isDeleted);
  const productIds = [...new Set(sizes.map((s) => String(s.productId)))];
  const items = (
    await m.Product.find({ _id: { $in: productIds }, isDeleted: { $ne: true } })
      .sort({ name: 1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .lean()
  ).filter((p) => !p.isDeleted);
  return {
    items: items.map(productDto),
    pageMeta: buildPageMeta({ page, limit, totalItems: productIds.length, sort: { name: 1 } })
  };
}

/**
 * PRD-S02 & PRD-F11 (XMOD-10): Public guard checking whether a raw material is referenced by any active product recipe,
 * addon BOM recipe, or direct retail packaged product/size link.
 */
export async function hasActiveRecipesUsingMaterial(materialId, context = {}) {
  const m = context.productModels ?? defaults;
  const [recipes, addons, retailSizes, retailProducts] = await Promise.all([
    typeof m.ProductRecipe?.find === 'function'
      ? m.ProductRecipe.find({
          'ingredients.materialId': materialId,
          isDeleted: { $ne: true }
        }).lean()
      : [],
    typeof m.ProductAddon?.find === 'function'
      ? m.ProductAddon.find({
          'ingredients.materialId': materialId,
          isDeleted: { $ne: true }
        }).lean()
      : [],
    typeof m.ProductSize?.find === 'function'
      ? m.ProductSize.find({
          linkedMaterialId: materialId,
          isDeleted: { $ne: true }
        }).lean()
      : [],
    typeof m.Product?.find === 'function'
      ? m.Product.find({
          linkedMaterialId: materialId,
          isDeleted: { $ne: true }
        }).lean()
      : []
  ]);

  const activeAddons = (addons ?? []).filter((a) => !a.isDeleted && a.isActive !== false);
  const sizeIds = [
    ...new Set([
      ...(recipes ?? []).map((r) => r.productSizeId),
      ...(retailSizes ?? []).map((s) => s._id)
    ])
  ];

  const sizes =
    sizeIds.length && typeof m.ProductSize?.find === 'function'
      ? (
          await m.ProductSize.find({ _id: { $in: sizeIds }, isDeleted: { $ne: true } }).lean()
        ).filter((s) => !s.isDeleted)
      : [];

  const productIds = [
    ...new Set([
      ...sizes.map((s) => String(s.productId)),
      ...(retailProducts ?? []).filter((p) => !p.isDeleted).map((p) => String(p._id))
    ])
  ];

  const activeProducts =
    productIds.length && typeof m.Product?.find === 'function'
      ? (
          await m.Product.find({ _id: { $in: productIds }, isDeleted: { $ne: true } }).lean()
        ).filter((p) => !p.isDeleted)
      : [];
  const activeProductIds = activeProducts.map((p) => String(p._id));
  const addonIds = activeAddons.map((a) => String(a._id));

  return {
    inUse: activeProductIds.length > 0 || addonIds.length > 0,
    recipeCount: (recipes ?? []).length,
    addonCount: addonIds.length,
    productCount: activeProductIds.length,
    productIds: activeProductIds,
    addonIds
  };
}

/**
 * PRD-S02 & PRD-F11 (XMOD-10): Guard that throws MATERIAL_USED_IN_ACTIVE_RECIPES (409) when a raw material is used in active product recipes or addons.
 */
export async function assertMaterialNotUsedInRecipes(materialId, context = {}) {
  const usage = await hasActiveRecipesUsingMaterial(materialId, context);
  if (usage.inUse) {
    throw new ApiError({
      code: 'MATERIAL_USED_IN_ACTIVE_RECIPES',
      status: 409,
      messageAr: `لا يمكن حذف المادة الخام لارتباطها بعدد (${usage.productCount}) من المنتجات النشطة و(${usage.addonCount}) من الإضافات`,
      details: usage
    });
  }
  return usage;
}

/**
 * PRD-S08 (XMOD-13) & PRD-D11: Delegates to order.public-service.js (or context.ordersPort)
 * instead of importing Order / OrderItem models directly inside the products module.
 */
export async function getTopPublicProducts(filters = {}, context = {}) {
  if (context.ordersPort?.getTopProductAggregates) {
    return context.ordersPort.getTopProductAggregates(filters, context);
  }
  return queryTopSellingOrderProducts(filters, context);
}

/**
 * PRD-S20: Export complete catalog bundle (categories, products, types, sizes, recipes, addons).
 */
export async function exportCatalogBundle(context = {}) {
  const m = context.productModels ?? defaults;
  const [categories, products, types, sizes, recipes, addons] = await Promise.all([
    m.ProductCategory.find({ isDeleted: { $ne: true } }).sort({ sortOrder: 1, _id: 1 }).lean(),
    m.Product.find({ isDeleted: { $ne: true } }).sort({ name: 1, _id: 1 }).lean(),
    m.ProductType.find({ isDeleted: { $ne: true } }).sort({ sortOrder: 1, _id: 1 }).lean(),
    m.ProductSize.find({ isDeleted: { $ne: true } }).sort({ sortOrder: 1, _id: 1 }).lean(),
    m.ProductRecipe.find({ isDeleted: { $ne: true } }).lean(),
    m.ProductAddon.find({ isDeleted: { $ne: true } }).sort({ sortOrder: 1, _id: 1 }).lean()
  ]);
  return {
    exportedAt: new Date().toISOString(),
    categories: categories.map((c) => ({
      id: String(c._id),
      name: c.name,
      description: c.description ?? '',
      isActive: c.isActive !== false,
      sortOrder: Number(c.sortOrder ?? 0)
    })),
    products: products.map(productDto),
    types: types.map(typeDto),
    sizes: sizes.map(sizeDto),
    recipes: recipes.map(recipeDto),
    addons: addons.map(addonDto)
  };
}
