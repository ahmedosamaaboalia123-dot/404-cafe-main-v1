import { createHash } from 'node:crypto';
import { buildPageMeta, buildSkipLimit, parsePage } from '../../platform/database/pagination.js';
import { toApiString } from '../../platform/database/decimal.js';
import { normalizeName } from '../../shared/utils/normalize-name.js';
import {
  Product,
  ProductAddon,
  ProductCategory,
  ProductSize,
  ProductType
} from './product.models.js';

const defaults = { Product, ProductAddon, ProductCategory, ProductSize, ProductType };
const safeRegex = (v) => normalizeName(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// PRD-S04: Two-Tier Menu Cache Architecture (Tier 1: O(1) Materialized Catalog Epoch + Tier 2: Bounded L1 Memory Cache)
let materializedCatalogEpoch = 1;
const catalogL1Cache = new Map();
const MAX_L1_CACHE_ENTRIES = 100;
const L1_CACHE_TTL_MS = 30_000;

// PRD-D20: Enforced Query maxTimeMS (8000ms) safety valve preventing hung connection pools
export const QUERY_MAX_TIME_MS = 8000;

// PRD-D19 & PRD-D20: Apply covered projection .select(...) and .maxTimeMS(...) safely
const applyQueryGuards = (query, selectFields = null) => {
  let q = query;
  if (typeof q?.maxTimeMS === 'function') q = q.maxTimeMS(QUERY_MAX_TIME_MS);
  if (selectFields && typeof q?.select === 'function') q = q.select(selectFields);
  return q;
};

export function getMaterializedCatalogEpoch() {
  return materializedCatalogEpoch;
}

export function bumpMaterializedCatalogEpoch() {
  materializedCatalogEpoch += 1;
  catalogL1Cache.clear();
  return materializedCatalogEpoch;
}

export function clearCatalogL1Cache() {
  catalogL1Cache.clear();
}

export function getCatalogL1CacheStats() {
  return {
    epoch: materializedCatalogEpoch,
    size: catalogL1Cache.size
  };
}

export async function getCatalog(filters = {}, context = {}) {
  const m = context.productModels ?? defaults;
  const useCache = context.enableCatalogCache === true || !context.productModels;
  const cacheKey = useCache
    ? `${materializedCatalogEpoch}:${JSON.stringify(filters ?? {})}`
    : null;

  if (cacheKey) {
    const cached = catalogL1Cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }

  const { page, limit } = parsePage(filters, { maxLimit: 5000 });
  const { skip } = buildSkipLimit({ page, limit });
  const categories = (
    await applyQueryGuards(
      m.ProductCategory.find({ isActive: true, isDeleted: { $ne: true } }),
      '_id name description sortOrder isActive isDeleted'
    )
      .sort({ sortOrder: 1, _id: 1 })
      .lean()
  ).filter((c) => c.isActive !== false && !c.isDeleted);
  const activeCategoryIds = categories.map((c) => c._id);
  const activeCategorySet = new Set(activeCategoryIds.map(String));

  if (filters.categoryId && !activeCategorySet.has(String(filters.categoryId))) {
    const emptyVersion = `${Number(materializedCatalogEpoch || 1).toString(16).padStart(8, '0')}0000000000000000`;
    return {
      catalogVersion: emptyVersion,
      categories: categories.map((c) => ({
        id: String(c._id),
        name: c.name,
        description: c.description ?? ''
      })),
      products: [],
      pageMeta: buildPageMeta({ page, limit, totalItems: 0, sort: { name: 1 } })
    };
  }

  // PRD-C05: Search by normalizedName instead of unindexed raw regex on name
  const searchPattern = filters.search ? safeRegex(filters.search) : '';
  const match = {
    status: 'ACTIVE',
    isVisibleInMenu: true,
    isDeleted: { $ne: true },
    ...(filters.excludeUnavailable === 'true' ? { isTemporarilyUnavailable: { $ne: true } } : {}),
    categoryId: filters.categoryId ? filters.categoryId : { $in: activeCategoryIds },
    ...(searchPattern ? { normalizedName: { $regex: searchPattern } } : {})
  };
  const [rawProducts, rawTotalItems] = await Promise.all([
    applyQueryGuards(
      m.Product.find(match),
      '_id name description archetype sku barcode imageId imageUrl categoryId isTemporarilyUnavailable unavailableReason catalogVersion version status isDeleted'
    )
      .sort({ name: 1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    m.Product.countDocuments(match)
  ]);
  // PRD-F08, PRD-F07 & PRD-F13: Enforce active category, non-deleted, and optional excludeUnavailable guards
  const products = rawProducts.filter(
    (p) =>
      !p.isDeleted &&
      activeCategorySet.has(String(p.categoryId)) &&
      (filters.excludeUnavailable !== 'true' || !p.isTemporarilyUnavailable)
  );
  const totalItems =
    products.length < rawProducts.length
      ? Math.max(0, rawTotalItems - (rawProducts.length - products.length))
      : rawTotalItems;
  const ids = products.map((p) => p._id);
  const productCategoryIds = [...new Set(products.map((p) => p.categoryId))];
  const types = (
    await applyQueryGuards(
      m.ProductType.find({
        productId: { $in: ids },
        isActive: true,
        isDeleted: { $ne: true },
        ...(filters.typeId ? { _id: filters.typeId } : {})
      }),
      '_id productId name sortOrder isActive isDeleted allowedMaterialIds version'
    )
      .sort({ sortOrder: 1, _id: 1 })
      .lean()
  ).filter((t) => !t.isDeleted && t.isActive !== false);
  const typeIds = types.map((t) => t._id);
  const [rawSizes, rawAddons] = await Promise.all([
    applyQueryGuards(
      m.ProductSize.find({
        productId: { $in: ids },
        typeId: { $in: typeIds },
        isActive: true,
        isDeleted: { $ne: true }
      }),
      '_id productId typeId name sellingPrice currency sku barcode isTemporarilyUnavailable unavailableReason sortOrder version isActive isDeleted'
    )
      .sort({ sortOrder: 1, _id: 1 })
      .lean(),
    applyQueryGuards(
      m.ProductAddon.find({
        $or: [
          { productId: { $in: ids } },
          { scope: 'CATEGORY', categoryId: { $in: productCategoryIds } },
          { scope: 'GLOBAL' }
        ],
        isActive: true,
        isDeleted: { $ne: true }
      }),
      '_id productId categoryId scope name sellingPrice currency notes isActive isDeleted version ingredients'
    )
      .sort({ sortOrder: 1, _id: 1 })
      .lean()
  ]);
  const sizes = rawSizes.filter((s) => !s.isDeleted && s.isActive !== false);
  const addons = rawAddons.filter((a) => !a.isDeleted && a.isActive !== false);
  const visibleProducts = filters.typeId
    ? products.filter((p) => types.some((t) => String(t.productId) === String(p._id)))
    : products;
  const rows = visibleProducts.map((p) => ({
    id: String(p._id),
    name: p.name,
    description: p.description ?? '',
    archetype: p.archetype ?? 'VARIANT_MATRIX',
    sku: p.sku ?? null,
    barcode: p.barcode ?? null,
    image: p.imageId ? { id: String(p.imageId), url: p.imageUrl ?? null } : null,
    category: { id: String(p.categoryId) },
    isAvailable: !p.isTemporarilyUnavailable,
    isTemporarilyUnavailable: Boolean(p.isTemporarilyUnavailable),
    unavailableReason: p.unavailableReason ?? null,
    types: types
      .filter((t) => String(t.productId) === String(p._id))
      .map((t) => ({
        id: String(t._id),
        name: t.name,
        sizes: sizes
          .filter((s) => String(s.typeId) === String(t._id))
          .map((s) => ({
            id: String(s._id),
            name: s.name,
            sku: s.sku ?? null,
            barcode: s.barcode ?? null,
            price: toApiString(s.sellingPrice),
            currency: s.currency,
            isAvailable: !s.isTemporarilyUnavailable && !p.isTemporarilyUnavailable,
            isTemporarilyUnavailable: Boolean(s.isTemporarilyUnavailable || p.isTemporarilyUnavailable)
          }))
      })),
    addons: addons
      .filter(
        (a) =>
          String(a.productId) === String(p._id) ||
          (a.scope === 'CATEGORY' && String(a.categoryId) === String(p.categoryId)) ||
          a.scope === 'GLOBAL'
      )
      .map((a) => ({
        id: String(a._id),
        scope: a.scope ?? 'PRODUCT',
        name: a.name,
        price: toApiString(a.sellingPrice),
        currency: a.currency
      }))
  }));
  // PRD-C04: O(1) Materialized Catalog Version calculation
  // Avoids Event Loop exhaustion from deep JSON serialization + SHA-256 over entire catalog
  const firstId = products[0]?._id ? String(products[0]._id).slice(-4) : '0000';
  const lastId =
    products.length > 0 ? String(products[products.length - 1]._id).slice(-4) : '0000';
  const epochPart = Number(materializedCatalogEpoch || 1).toString(16).padStart(8, '0');
  const countPart = Number(totalItems || 0).toString(16).padStart(8, '0');
  const catalogVersion = `${epochPart}${countPart}${firstId}${lastId}`;
  const response = {
    catalogVersion,
    materializedEpoch: materializedCatalogEpoch,
    categories: categories.map((c) => ({
      id: String(c._id),
      name: c.name,
      description: c.description ?? ''
    })),
    products: rows,
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { name: 1 } })
  };

  if (cacheKey) {
    if (catalogL1Cache.size >= MAX_L1_CACHE_ENTRIES) {
      const oldestKey = catalogL1Cache.keys().next().value;
      if (oldestKey !== undefined) catalogL1Cache.delete(oldestKey);
    }
    catalogL1Cache.set(cacheKey, {
      value: response,
      expiresAt: Date.now() + L1_CACHE_TTL_MS
    });
  }
  return response;
}
export async function searchVisibleProductsForAi(filters = {}, context = {}) {
  const result = await getCatalog(
    { ...filters, page: 1, limit: Math.min(filters.limit ?? 10, 10) },
    context
  );
  return result.products.map(
    ({ id, name, description, image, category, isAvailable, types, addons }) => ({
      id,
      name,
      description,
      image,
      category,
      isAvailable,
      types,
      addons
    })
  );
}

/**
 * PRD-S16: High-performance Barcode/SKU Resolution Contract for POS Scanner (<16ms)
 */
export async function resolveProductOrSizeByBarcode(code, context = {}) {
  const m = context.productModels ?? defaults;
  const cleanCode = String(code ?? '').trim();
  if (!cleanCode) {
    return { matched: false, matchType: null, product: null, size: null };
  }

  // 1. Search size by barcode or sku first (most specific for variant POS scanning)
  const sizeQuery = m.ProductSize.findOne({
    $or: [{ barcode: cleanCode }, { sku: cleanCode }],
    isActive: true,
    isDeleted: { $ne: true }
  });
  const size = typeof sizeQuery?.lean === 'function' ? await sizeQuery.lean() : await sizeQuery;

  if (size) {
    const [product, type] = await Promise.all([
      m.Product.findOne({
        _id: size.productId,
        status: 'ACTIVE',
        isDeleted: { $ne: true }
      }).lean(),
      size.typeId
        ? m.ProductType.findOne({ _id: size.typeId, isDeleted: { $ne: true } }).lean()
        : null
    ]);

    if (product) {
      return {
        matched: true,
        matchType: 'SIZE',
        product: {
          id: String(product._id),
          name: product.name,
          archetype: product.archetype,
          categoryId: String(product.categoryId),
          isAvailable: !product.isTemporarilyUnavailable
        },
        size: {
          id: String(size._id),
          name: size.name,
          sku: size.sku ?? null,
          barcode: size.barcode ?? null,
          price: toApiString(size.sellingPrice),
          currency: size.currency,
          isAvailable: !size.isTemporarilyUnavailable && !product.isTemporarilyUnavailable
        },
        type: type ? { id: String(type._id), name: type.name } : null
      };
    }
  }

  // 2. Search product by barcode or sku
  const prodQuery = m.Product.findOne({
    $or: [{ barcode: cleanCode }, { sku: cleanCode }],
    status: 'ACTIVE',
    isDeleted: { $ne: true }
  });
  const product = typeof prodQuery?.lean === 'function' ? await prodQuery.lean() : await prodQuery;

  if (product) {
    const rawSizes = await m.ProductSize.find({
      productId: product._id,
      isActive: true,
      isDeleted: { $ne: true }
    }).sort({ sortOrder: 1, _id: 1 }).lean();

    return {
      matched: true,
      matchType: 'PRODUCT',
      product: {
        id: String(product._id),
        name: product.name,
        archetype: product.archetype,
        categoryId: String(product.categoryId),
        isAvailable: !product.isTemporarilyUnavailable
      },
      sizes: (rawSizes || []).map((s) => ({
        id: String(s._id),
        name: s.name,
        sku: s.sku ?? null,
        barcode: s.barcode ?? null,
        price: toApiString(s.sellingPrice),
        currency: s.currency,
        isAvailable: !s.isTemporarilyUnavailable && !product.isTemporarilyUnavailable
      }))
    };
  }

  return {
    matched: false,
    matchType: null,
    product: null,
    size: null
  };
}

/**
 * PRD-S09: Offline-First POS Catalog Package Contract
 * Bundles all active categories, products, sizes, addons, and barcode index into an offline package
 */
export async function getOfflinePosBundle(context = {}) {
  const catalog = await getCatalog({ page: 1, limit: 1000 }, context);
  const barcodeMap = {};
  for (const prod of catalog.products || []) {
    if (prod.barcode) barcodeMap[prod.barcode] = { productId: prod.id, sizeId: null };
    if (prod.sku) barcodeMap[prod.sku] = { productId: prod.id, sizeId: null };
    for (const type of prod.types || []) {
      for (const size of type.sizes || []) {
        if (size.barcode) barcodeMap[size.barcode] = { productId: prod.id, sizeId: size.id };
        if (size.sku) barcodeMap[size.sku] = { productId: prod.id, sizeId: size.id };
      }
    }
  }

  return {
    offlineProtocolVersion: '1.0',
    generatedAt: new Date().toISOString(),
    catalogVersion: catalog.catalogVersion,
    materializedEpoch: catalog.materializedEpoch,
    categories: catalog.categories,
    products: catalog.products,
    barcodeMap,
    resilienceMeta: {
      totalProducts: (catalog.products || []).length,
      offlineSupported: true,
      offlineTtlMs: 86_400_000 // 24 hours valid offline cache
    }
  };
}
