import { readPageMeta } from "@/api/pagination";

const str = (value, fallback = "") => (value === undefined || value === null ? fallback : String(value));

export const PRODUCT_STATUSES = Object.freeze({ ACTIVE: "نشط", INACTIVE: "موقوف" });
export const PRODUCT_ARCHETYPE_LABELS = Object.freeze({
  SIMPLE: "منتج بسيط (سعر موحد)",
  VARIANT_MATRIX: "متعدد الأنواع والأحجام",
  RETAIL: "منتج معبأ / تجزئة (باركود)",
});
export const ADDON_SCOPE_LABELS = Object.freeze({
  PRODUCT: "خاص بالمنتج",
  CATEGORY: "مرتبط بقسم كامل",
  GLOBAL: "عام لجميع المنتجات",
});

export const STOCK_HEALTH_LABELS = Object.freeze({
  HEALTHY: "وصفة مكتملة ورصيد آمن",
  NEAR_EXPIRY: "تنبيه: دفعة قريبة الانتهاء",
  INSUFFICIENT_STOCK: "عجز رصيد خامات",
  MISSING_RECIPE: "بلا وصفة خامات",
  PARTIAL_RECIPE: "وصفة جزئية لبعض الأحجام",
  NO_SIZES: "بدون أحجام مسعرة",
  TEMPORARILY_UNAVAILABLE_86: "موقوف مؤقتاً (86)",
});

const cleanCategory = (category = {}) => ({
  ...category,
  id: str(category.id),
  name: category.name || "",
  description: category.description ?? "",
  isActive: category.isActive !== false,
  sortOrder: Number(category.sortOrder ?? 0),
  version: Number(category.version ?? 0),
});

const cleanProduct = (product = {}) => {
  const archetype = product.archetype || "VARIANT_MATRIX";
  const imageId = product.imageId ? str(product.imageId) : null;
  const imageUrl = product.imageUrl
    ? str(product.imageUrl)
    : imageId
      ? `/api/v1/media/${encodeURIComponent(imageId)}/content`
      : null;
  return {
    ...product,
    id: str(product.id),
    name: product.name || "",
    description: product.description ?? "",
    archetype,
    archetypeLabel: PRODUCT_ARCHETYPE_LABELS[archetype] || archetype,
    sku: product.sku ? str(product.sku) : null,
    barcode: product.barcode ? str(product.barcode) : null,
    linkedMaterialId: product.linkedMaterialId ? str(product.linkedMaterialId) : null,
    retailQuantitySmall: str(product.retailQuantitySmall ?? "1", "1"),
    imageId,
    imageUrl,
    categoryId: str(product.categoryId),
    isVisibleInMenu: Boolean(product.isVisibleInMenu),
    isTemporarilyUnavailable: Boolean(product.isTemporarilyUnavailable),
    unavailableReason: product.unavailableReason ? str(product.unavailableReason) : null,
    status: product.status || "ACTIVE",
    statusLabel: PRODUCT_STATUSES[product.status] || product.status || "—",
    sizesCount: Number(product.sizesCount ?? 0),
    minPrice: product.minPrice != null ? str(product.minPrice) : null,
    maxPrice: product.maxPrice != null ? str(product.maxPrice) : null,
    stockHealth: product.stockHealth || "HEALTHY",
    stockHealthLabel: STOCK_HEALTH_LABELS[product.stockHealth] || STOCK_HEALTH_LABELS.HEALTHY,
    catalogVersion: Number(product.catalogVersion ?? 1),
    version: Number(product.version ?? 0),
  };
};

const cleanType = (type = {}) => ({
  ...type,
  id: str(type.id),
  productId: str(type.productId),
  name: type.name || "",
  allowedMaterialIds: (type.allowedMaterialIds || []).map(String),
  allowedMaterials: (type.allowedMaterials || []).map((item) => ({
    id: str(item.id),
    name: item.name || "",
    referenceLargeUnitPrice: item.referenceLargeUnitPrice == null ? null : str(item.referenceLargeUnitPrice),
    conversionFactor: str(item.conversionFactor ?? "0", "0"),
    smallUnitName: item.smallUnitName || "",
  })),
  isActive: type.isActive !== false,
  sortOrder: Number(type.sortOrder ?? 0),
  version: Number(type.version ?? 0),
});

const cleanSize = (size = {}) => ({
  ...size,
  id: str(size.id),
  productId: str(size.productId),
  typeId: str(size.typeId),
  name: size.name || "",
  sku: size.sku ? str(size.sku) : null,
  barcode: size.barcode ? str(size.barcode) : null,
  sellingPrice: str(size.sellingPrice ?? "0", "0"),
  currency: size.currency || "EGP",
  isActive: size.isActive !== false,
  sortOrder: Number(size.sortOrder ?? 0),
  version: Number(size.version ?? 0),
});

const cleanAddon = (addon = {}) => {
  const scope = addon.scope || "PRODUCT";
  return {
    ...addon,
    id: str(addon.id),
    scope,
    scopeLabel: ADDON_SCOPE_LABELS[scope] || scope,
    productId: addon.productId ? str(addon.productId) : null,
    categoryId: addon.categoryId ? str(addon.categoryId) : null,
    name: addon.name || "",
    notes: addon.notes || "",
    sellingPrice: str(addon.sellingPrice ?? "0", "0"),
    currency: addon.currency || "EGP",
    ingredients: (addon.ingredients || []).map((item) => ({
      materialId: str(item.materialId),
      quantitySmall: str(item.quantitySmall ?? "0", "0"),
      prepLossPercent: Number(item.prepLossPercent ?? 0),
      materialName: item.materialName || item.materialNameSnapshot || "",
      unitName: item.unitName || item.unitNameSnapshot || "",
    })),
    isActive: addon.isActive !== false,
    sortOrder: Number(addon.sortOrder ?? 0),
    version: Number(addon.version ?? 0),
  };
};

const cleanRecipe = (recipe = {}) => ({
  ...recipe,
  id: str(recipe.id),
  productSizeId: str(recipe.productSizeId),
  ingredients: (recipe.ingredients || []).map((item) => ({
    ...item,
    materialId: str(item.materialId),
    quantitySmall: str(item.quantitySmall ?? "0", "0"),
    prepLossPercent: Number(item.prepLossPercent ?? 0),
    smallUnitId: str(item.smallUnitId),
    materialName: item.materialName || item.materialNameSnapshot || "",
    unitName: item.unitName || item.unitNameSnapshot || "",
  })),
  version: Number(recipe.version ?? 0),
});

const cleanCostPreview = (preview = {}) => ({
  ...preview,
  sizeId: str(preview.sizeId),
  available: Boolean(preview.available),
  cost: preview.cost == null ? null : str(preview.cost),
  profit: preview.profit == null ? null : str(preview.profit),
  margin: preview.margin == null ? null : str(preview.margin),
  costCompleteness: preview.costCompleteness || "MISSING_RECIPE",
  costSource: preview.costSource || "NONE",
  stockHealth: preview.stockHealth || (preview.available ? "HEALTHY" : "INSUFFICIENT_STOCK"),
  stockHealthLabel:
    STOCK_HEALTH_LABELS[preview.stockHealth] ||
    (preview.available ? STOCK_HEALTH_LABELS.HEALTHY : STOCK_HEALTH_LABELS.INSUFFICIENT_STOCK),
  expiryWarnings: Array.isArray(preview.expiryWarnings) ? preview.expiryWarnings : [],
});

export function toProductsScreen(data = {}) {
  const products = (data.products || []).map(cleanProduct);
  const active = Number(data.summary?.active ?? data.summary?.ACTIVE ?? 0);
  const inactive = Number(data.summary?.inactive ?? data.summary?.INACTIVE ?? 0);
  return {
    products,
    summary: {
      active,
      inactive,
      total: Number(data.summary?.total ?? active + inactive),
      visibleInPage: Number(data.summary?.visibleInPage ?? products.filter((p) => p.isVisibleInMenu).length),
      unavailableInPage: Number(data.summary?.unavailableInPage ?? products.filter((p) => p.isTemporarilyUnavailable).length),
      categoriesCount: Number(data.summary?.categoriesCount ?? (data.filters?.categories || []).filter((c) => c.isActive !== false).length),
    },
    filters: {
      categories: (data.filters?.categories || []).map(cleanCategory),
      statuses: data.filters?.statuses ?? ["ACTIVE", "INACTIVE"],
    },
    pageMeta: readPageMeta(data.pageMeta, products.length),
  };
}

export function toCentralAddons(data = {}) {
  const addons = (data.addons || []).map(cleanAddon);
  return {
    addons,
    categories: (data.categories || []).map(cleanCategory),
    pageMeta: readPageMeta(data.pageMeta, addons.length),
  };
}

export function toProductDetails(data = {}) {
  const recipes = (data.recipes || []).map(cleanRecipe);
  const recipeBySize = Object.fromEntries(recipes.map((recipe) => [recipe.productSizeId, recipe]));
  return {
    product: data.product ? cleanProduct(data.product) : null,
    types: (data.types || []).map(cleanType),
    sizes: (data.sizes || []).map(cleanSize),
    recipes,
    recipeBySize,
    addons: (data.addons || []).map(cleanAddon),
    costPreview: (data.costPreview || []).map(cleanCostPreview),
    costBySize: Object.fromEntries((data.costPreview || []).map((preview) => [str(preview.sizeId), cleanCostPreview(preview)])),
  };
}

export function toCategoryOptions(categories = []) {
  return categories.filter((category) => category.isActive !== false).map((category) => ({ value: category.id, label: category.name }));
}
