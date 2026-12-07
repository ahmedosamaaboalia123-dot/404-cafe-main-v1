import { sendCreated, sendSuccess } from '../../platform/http/response.js';
import {
  getCatalog,
  getOfflinePosBundle,
  resolveProductOrSizeByBarcode
} from './catalog.queries.js';
import {
  exportCatalogBundle,
  getCentralAddons,
  getProductDetails,
  getProductsScreen,
  getTopPublicProducts
} from './product.queries.js';
import {
  addonDto,
  addProductSize,
  addProductSizeWithCost,
  addProductType,
  bulkUpdateProducts,
  createAddon,
  createCategory,
  createProduct,
  deleteProduct,
  deleteProductSize,
  deleteProductType,
  deleteAddon,
  toggleProductAvailability,
  importCatalogBundle,
  productDto,
  sizeDto,
  typeDto,
  updateCategory,
  updateAddon,
  updateProduct,
  updateProductSize,
  updateProductType
} from './product.service.js';
import {
  buildReverseBomDependencyGraph,
  getRecipeRevisionHistory,
  recipeDto,
  replaceRecipeWithCost,
  replaceSizeRecipe,
  swapEmergencyRecipeMaterial
} from './recipe.service.js';
const ctx = (req, d) => ({ ...req.auth, ...d.serviceContext });

/**
 * PRD-S05: CQRS Query Controller (Read-Only Projections)
 */
export function createProductQueryController(d) {
  return {
    screen: async (req, res) =>
      sendSuccess(res, await getProductsScreen(req.validated.query, ctx(req, d))),
    centralAddons: async (req, res) =>
      sendSuccess(res, await getCentralAddons(req.validated.query, ctx(req, d))),
    details: async (req, res) =>
      sendSuccess(res, await getProductDetails(req.validated.params.id, ctx(req, d))),
    recipeRevisions: async (req, res) =>
      sendSuccess(res, await getRecipeRevisionHistory(req.validated.params.id, ctx(req, d))),
    materialDependencyGraph: async (req, res) =>
      sendSuccess(
        res,
        await buildReverseBomDependencyGraph([req.validated.params.id], ctx(req, d))
      ),
    exportCatalog: async (req, res) =>
      sendSuccess(res, await exportCatalogBundle(ctx(req, d))),
    catalog: async (req, res) => {
      const data = await getCatalog(req.validated.query, ctx(req, d));
      const etag = `"${data.catalogVersion}"`;
      if (req.headers['if-none-match'] === etag) return res.status(304).end();
      res.set('ETag', etag);
      return sendSuccess(res, data);
    },
    topProducts: async (req, res) =>
      sendSuccess(res, await getTopPublicProducts(req.validated.query, ctx(req, d))),
    // PRD-S16: Barcode resolution controller endpoint
    resolveBarcode: async (req, res) =>
      sendSuccess(res, await resolveProductOrSizeByBarcode(req.params.code, ctx(req, d))),
    // PRD-S09: Offline POS package bundle controller endpoint
    offlineBundle: async (req, res) =>
      sendSuccess(res, await getOfflinePosBundle(ctx(req, d)))
  };
}

/**
 * PRD-S05: CQRS Command Controller (Transactional Domain Mutations)
 */
export function createProductCommandController(d) {
  return {
    createCentralAddon: async (req, res) => {
      const created = await createAddon(null, req.validated.body, ctx(req, d));
      sendCreated(res, {
        addon: addonDto(created),
        costCompleteness: created.ingredients?.length ? 'COMPLETE' : 'NO_INVENTORY_RECIPE'
      });
    },
    bulkUpdateProducts: async (req, res) =>
      sendSuccess(res, await bulkUpdateProducts(req.validated.body, ctx(req, d))),
    importCatalog: async (req, res) =>
      sendCreated(res, await importCatalogBundle(req.validated.body, ctx(req, d))),
    createCategory: async (req, res) =>
      sendCreated(res, { category: await createCategory(req.validated.body, ctx(req, d)) }),
    updateCategory: async (req, res) =>
      sendSuccess(res, {
        category: await updateCategory(req.validated.params.id, req.validated.body, ctx(req, d))
      }),
    createProduct: async (req, res) =>
      sendCreated(res, {
        product: productDto(await createProduct(req.validated.body, ctx(req, d)))
      }),
    updateProduct: async (req, res) =>
      sendSuccess(res, {
        product: productDto(
          await updateProduct(req.validated.params.id, req.validated.body, ctx(req, d))
        )
      }),
    createType: async (req, res) =>
      sendCreated(res, {
        type: typeDto(
          await addProductType(req.validated.params.id, req.validated.body, ctx(req, d))
        )
      }),
    updateType: async (req, res) =>
      sendSuccess(res, {
        type: typeDto(
          await updateProductType(
            req.validated.params.id,
            req.validated.params.typeId,
            req.validated.body,
            ctx(req, d)
          )
        )
      }),
    deleteType: async (req, res) =>
      sendSuccess(
        res,
        await deleteProductType(
          req.validated.params.id,
          req.validated.params.typeId,
          ctx(req, d)
        )
      ),
    createSize: async (req, res) => {
      const { size, recipe, costPreview } = await addProductSizeWithCost(
        req.validated.params.id,
        req.validated.body,
        ctx(req, d)
      );
      sendCreated(res, {
        size: sizeDto(size),
        recipe: recipe ? recipeDto(recipe) : null,
        costPreview: costPreview ?? null
      });
    },
    updateSize: async (req, res) =>
      sendSuccess(res, {
        size: sizeDto(
          await updateProductSize(req.validated.params.id, req.validated.body, ctx(req, d))
        )
      }),
    deleteSize: async (req, res) =>
      sendSuccess(res, await deleteProductSize(req.validated.params.id, ctx(req, d))),
    deleteProduct: async (req, res) =>
      sendSuccess(res, await deleteProduct(req.validated.params.id, ctx(req, d))),
    recipe: async (req, res) => {
      const { recipe, costPreview } = await replaceRecipeWithCost(
        req.validated.params.id,
        req.validated.body,
        ctx(req, d)
      );
      sendSuccess(res, {
        recipe: recipeDto(recipe),
        costPreview: costPreview ?? null
      });
    },
    addon: async (req, res) => {
      const created = await createAddon(req.validated.params.id, req.validated.body, ctx(req, d));
      sendCreated(res, {
        addon: addonDto(created),
        costCompleteness: created.ingredients?.length ? 'COMPLETE' : 'NO_INVENTORY_RECIPE'
      });
    },
    updateAddon: async (req, res) => {
      const updated = await updateAddon(req.validated.params.id, req.validated.body, ctx(req, d));
      sendSuccess(res, {
        addon: addonDto(updated),
        costCompleteness: updated.ingredients?.length ? 'COMPLETE' : 'NO_INVENTORY_RECIPE'
      });
    },
    deleteAddon: async (req, res) => {
      sendSuccess(res, await deleteAddon(req.validated.params.id, ctx(req, d)));
    },
    toggleAvailability: async (req, res) => {
      const updated = await toggleProductAvailability(
        req.validated.params.id,
        req.validated.body,
        ctx(req, d)
      );
      sendSuccess(res, { product: productDto(updated) });
    },
    emergencySwap: async (req, res) => {
      const result = await swapEmergencyRecipeMaterial(req.validated.body, ctx(req, d));
      sendSuccess(res, result);
    }
  };
}

export function createProductController(d) {
  return {
    ...createProductQueryController(d),
    ...createProductCommandController(d)
  };
}
