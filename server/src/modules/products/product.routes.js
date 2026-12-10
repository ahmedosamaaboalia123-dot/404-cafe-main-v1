import { Router } from 'express';
import { employeeAuth } from '../../platform/auth/employee-auth.middleware.js';
import { requirePermission } from '../../platform/auth/permission.middleware.js';
import { asyncHandler } from '../../platform/http/async-handler.js';
import { idempotentAsyncHandler } from '../../platform/http/idempotent-handler.js';
import { validate } from '../../platform/http/validate.middleware.js';
import { AUTH_PERMISSIONS } from '../../shared/constants/auth.constants.js';
import {
  createProductCommandController,
  createProductQueryController
} from './product.controller.js';
import {
  addonBody,
  bulkProductsBody,
  catalogQuery,
  centralAddonsQuery,
  createCategoryBody,
  createProductBody,
  createSizeBody,
  createTypeBody,
  emergencyMaterialSwapBody,
  idParams,
  importCatalogBody,
  productsQuery,
  publicTopQuery,
  recipeBody,
  toggleAvailabilityBody,
  typeParams,
  updateCategoryBody,
  updateAddonBody,
  updateProductBody,
  updateSizeBody,
  updateTypeBody
} from './product.validation.js';

/**
 * PRD-C12: End-to-end idempotency wrapper for product command routes.
 * Enforces idempotency deduplication and replay whenever Idempotency-Key is supplied (or enforceIdempotency is enabled).
 */
export function idempotentProductHandler(scope, handler, d = {}) {
  const idem = idempotentAsyncHandler(scope, handler, { operationModel: d.operationModel });
  const fallback = asyncHandler(handler);
  const middleware = function productCommandMiddleware(req, res, next) {
    if (req.get('idempotency-key') || d.enforceIdempotency) {
      return idem(req, res, next);
    }
    return fallback(req, res, next);
  };
  Object.defineProperty(middleware, 'operationScope', { value: scope });
  return middleware;
}

/**
 * PRD-S05: CQRS Read-Side Query Router (GET endpoints only)
 */
export function createProductQueryRouter(d = {}) {
  const r = Router(),
    q = createProductQueryController(d);
  r.get(
    '/products-screen',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_READ),
    validate({ query: productsQuery }),
    asyncHandler(q.screen)
  );
  r.get(
    '/product-addons',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_READ),
    validate({ query: centralAddonsQuery }),
    asyncHandler(q.centralAddons)
  );
  r.get(
    '/products-catalog/export',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_READ),
    asyncHandler(q.exportCatalog)
  );
  // PRD-S16: Fast Barcode/SKU Resolution for Cashier POS (MUST precede /products/:id)
  r.get(
    '/products/barcode/:code',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_READ),
    asyncHandler(q.resolveBarcode)
  );
  // PRD-S09: Offline-First POS Catalog Package (MUST precede /products/:id)
  r.get(
    '/products/offline-bundle',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_READ),
    asyncHandler(q.offlineBundle)
  );
  r.get(
    '/products/:id',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_READ),
    validate({ params: idParams }),
    asyncHandler(q.details)
  );
  r.get(
    '/sizes/:id/recipe/revisions',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_READ),
    validate({ params: idParams }),
    asyncHandler(q.recipeRevisions)
  );
  r.get(
    '/materials/:id/dependency-graph',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_READ),
    validate({ params: idParams }),
    asyncHandler(q.materialDependencyGraph)
  );
  return r;
}

/**
 * PRD-S05 & PRD-C12: CQRS Write-Side Command Router with End-to-End Idempotency
 */
export function createProductCommandRouter(d = {}) {
  const r = Router(),
    c = createProductCommandController(d);
  r.post(
    '/product-addons',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ body: addonBody }),
    idempotentProductHandler('products.central-addon.create', c.createCentralAddon, d)
  );
  r.post(
    '/products-catalog/import',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ body: importCatalogBody }),
    idempotentProductHandler('products.catalog.import', c.importCatalog, d)
  );
  r.patch(
    '/products/bulk',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ body: bulkProductsBody }),
    idempotentProductHandler('products.bulk.update', c.bulkUpdateProducts, d)
  );
  r.post(
    '/product-categories',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ body: createCategoryBody }),
    idempotentProductHandler('products.category.create', c.createCategory, d)
  );
  r.patch(
    '/product-categories/:id',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: idParams, body: updateCategoryBody }),
    idempotentProductHandler('products.category.update', c.updateCategory, d)
  );
  r.post(
    '/products',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ body: createProductBody }),
    idempotentProductHandler('products.product.create', c.createProduct, d)
  );
  r.patch(
    '/products/:id',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: idParams, body: updateProductBody }),
    idempotentProductHandler('products.product.update', c.updateProduct, d)
  );
  r.delete(
    '/products/:id',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: idParams }),
    idempotentProductHandler('products.product.delete', c.deleteProduct, d)
  );
  r.patch(
    '/products/:id/availability',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: idParams, body: toggleAvailabilityBody }),
    idempotentProductHandler('products.product.toggle-availability', c.toggleAvailability, d)
  );
  r.post(
    '/products/recipes/emergency-swap',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ body: emergencyMaterialSwapBody }),
    idempotentProductHandler('products.recipe.emergency-swap', c.emergencySwap, d)
  );
  r.post(
    '/products/:id/types',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: idParams, body: createTypeBody }),
    idempotentProductHandler('products.type.create', c.createType, d)
  );
  r.patch(
    '/products/:id/types/:typeId',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: typeParams, body: updateTypeBody }),
    idempotentProductHandler('products.type.update', c.updateType, d)
  );
  r.delete(
    '/products/:id/types/:typeId',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: typeParams }),
    idempotentProductHandler('products.type.delete', c.deleteType, d)
  );
  r.post(
    '/products/:id/sizes',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: idParams, body: createSizeBody }),
    idempotentProductHandler('products.size.create', c.createSize, d)
  );
  r.post(
    '/products/:id/addons',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: idParams, body: addonBody }),
    idempotentProductHandler('products.addon.create', c.addon, d)
  );
  r.patch(
    '/product-addons/:id',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: idParams, body: updateAddonBody }),
    idempotentProductHandler('products.addon.update', c.updateAddon, d)
  );
  r.delete(
    '/product-addons/:id',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: idParams }),
    idempotentProductHandler('products.addon.delete', c.deleteAddon, d)
  );
  r.put(
    '/product-sizes/:id/recipe',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: idParams, body: recipeBody }),
    idempotentProductHandler('products.recipe.replace', c.recipe, d)
  );
  r.patch(
    '/product-sizes/:id',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: idParams, body: updateSizeBody }),
    idempotentProductHandler('products.size.update', c.updateSize, d)
  );
  r.delete(
    '/product-sizes/:id',
    requirePermission(AUTH_PERMISSIONS.PRODUCTS_MANAGE),
    validate({ params: idParams }),
    idempotentProductHandler('products.size.delete', c.deleteSize, d)
  );
  return r;
}

/**
 * PRD-S10: In-memory sliding window rate limiter for public catalog endpoints.
 */
export function createPublicCatalogRateLimiter(options = {}) {
  const windowMs = options.windowMs ?? 60_000;
  const maxRequests = options.maxRequests ?? 120;
  const hits = new Map();

  return function publicCatalogRateLimiter(req, res, next) {
    if (options.disabled) return next();
    const key = req.ip || req.headers['x-forwarded-for'] || 'client';
    const now = Date.now();
    const record = hits.get(key) || { count: 0, resetAt: now + windowMs };

    if (now > record.resetAt) {
      record.count = 0;
      record.resetAt = now + windowMs;
    }

    record.count += 1;
    hits.set(key, record);

    if (record.count > maxRequests) {
      res.setHeader('Retry-After', Math.ceil((record.resetAt - now) / 1000));
      return res.status(429).json({
        ok: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'تم تجاوز الحد المسموح للطلبات، يرجى الانتظار قليلاً'
        }
      });
    }

    res.setHeader('X-RateLimit-Limit', maxRequests);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, maxRequests - record.count));
    res.setHeader('X-RateLimit-Reset', Math.ceil(record.resetAt / 1000));
    next();
  };
}

export function createProductRouter(d) {
  const r = Router();
  r.use(employeeAuth(d.config, d.authDependencies));
  r.use(createProductQueryRouter(d));
  r.use(createProductCommandRouter(d));
  return r;
}
export function createCatalogRouter(d = {}) {
  const r = Router(),
    q = createProductQueryController(d);
  const limiter = createPublicCatalogRateLimiter(d.rateLimiterOptions);
  r.use(limiter);
  r.get('/catalog', validate({ query: catalogQuery }), asyncHandler(q.catalog));
  // PRD-S16: Fast Barcode Resolution for POS / Kiosk
  r.get('/catalog/barcode/:code', asyncHandler(q.resolveBarcode));
  // PRD-S09: Offline POS Resilience Package
  r.get('/catalog/offline-bundle', asyncHandler(q.offlineBundle));
  // Public best sellers: no employeeAuth, ids/names/quantities only.
  r.get(
    '/products/public/top',
    validate({ query: publicTopQuery }),
    asyncHandler(q.topProducts)
  );
  return r;
}
