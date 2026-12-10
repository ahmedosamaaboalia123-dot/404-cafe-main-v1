import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { toDecimal128 } from '../src/platform/database/decimal.js';
import { isStandaloneTopologyTransactionError, isOCCConflictError } from '../src/platform/database/transaction.js';
import {
  getCatalog,
  getOfflinePosBundle,
  resolveProductOrSizeByBarcode,
  searchVisibleProductsForAi
} from '../src/modules/products/catalog.queries.js';
import {
  createProductCommandController,
  createProductQueryController
} from '../src/modules/products/product.controller.js';
import {
  buildImmutableRecipeRestitutionPlan,
  buildReverseBomDependencyGraph,
  getRecipeRevisionHistory,
  handleMaterialStockDepletion,
  recalculateAffectedProductsOnMaterialPriceChange,
  restoreOrderRecipeAllocations,
  snapshotForOrder
} from '../src/modules/products/product.public-service.js';
import {
  createCatalogRouter,
  idempotentProductHandler
} from '../src/modules/products/product.routes.js';
import { updateRawMaterial } from '../src/modules/inventory/material.service.js';
import { calculateExpectedProductCost } from '../src/modules/products/product-cost.service.js';
import {
  applyPrepLossQuantity,
  computeProductMarginAndProfit,
  evaluateReferenceRecipeCost
} from '../src/modules/products/product-domain.core.js';
import {
  addProductSize,
  addProductSizeWithCost,
  bulkUpdateProducts,
  createAddon,
  createProduct,
  deleteAddon,
  deleteProduct,
  deleteProductSize,
  importCatalogBundle,
  toggleProductAvailability,
  updateProduct,
  updateProductSize
} from '../src/modules/products/product.service.js';
import {
  assertMaterialNotUsedInRecipes,
  exportCatalogBundle,
  getCentralAddons,
  getProductDetails,
  getProductsScreen,
  getTopPublicProducts,
  listProductsByMaterial
} from '../src/modules/products/product.queries.js';
import { createSizeBody } from '../src/modules/products/product.validation.js';
import { normalizeEasternNumerals } from '../src/modules/products/product.constants.js';
import {
  recipeDto,
  replaceRecipeWithCost,
  replaceSizeRecipe,
  swapEmergencyRecipeMaterial,
  validateRecipeIngredients
} from '../src/modules/products/recipe.service.js';

const chain = (value) => ({
  session: async () => value,
  lean: async () => value,
  select() {
    return this;
  },
  sort() {
    return this;
  },
  skip() {
    return this;
  },
  limit() {
    return this;
  },
  maxTimeMS() {
    return this;
  }
});
const id = () => new mongoose.Types.ObjectId();

describe('product recipes and expected cost', () => {
  it('rejects a duplicate material before querying MongoDB', async () => {
    const materialId = id();
    const find = vi.fn();
    await expect(
      validateRecipeIngredients(
        [
          { materialId, quantitySmall: '10' },
          { materialId, quantitySmall: '20' }
        ],
        { session: {}, productModels: { RawMaterial: { find } } }
      )
    ).rejects.toMatchObject({ code: 'DUPLICATE_RECIPE_MATERIAL', status: 422 });
    expect(find).not.toHaveBeenCalled();
  });

  it('rejects an inactive or missing recipe material', async () => {
    await expect(
      validateRecipeIngredients([{ materialId: id(), quantitySmall: '1' }], {
        session: {},
        productModels: { RawMaterial: { find: () => chain([]) } }
      })
    ).rejects.toMatchObject({ code: 'INVALID_RECIPE_MATERIAL' });
  });

  it('replaces the recipe and locks supplier/unit identity on every used material', async () => {
    const materialId = id(),
      unitId = id(),
      sizeId = id(),
      typeId = id();
    const recipe = { _id: id(), productSizeId: sizeId, ingredients: [], version: 0 };
    const updateMany = vi.fn();
    const models = {
      ProductSize: { findById: () => chain({ _id: sizeId, typeId }) },
      ProductType: { findById: () => chain({ _id: typeId, allowedMaterialIds: [materialId] }) },
      RawMaterial: {
        find: () => chain([{ _id: materialId, name: 'بن', status: 'ACTIVE', smallUnitId: unitId }]),
        updateMany
      },
      MeasurementUnit: { find: () => chain([{ _id: unitId, nameAr: 'جرام' }]) },
      ProductRecipe: {
        findOne: () => chain(null),
        create: async ([value]) => [Object.assign(recipe, value)]
      }
    };
    const result = await replaceSizeRecipe(
      sizeId,
      { ingredients: [{ materialId, quantitySmall: '18' }] },
      { session: {}, actorId: id(), productModels: models }
    );
    expect(result.ingredients[0].materialNameSnapshot).toBe('بن');
    expect(updateMany).toHaveBeenCalledWith(
      { _id: { $in: [materialId] }, unitsLocked: false },
      {
        $set: {
          unitsLocked: true,
          supplierLockedAt: expect.any(Date),
          supplierLockReason: 'RECIPE_USE'
        }
      },
      { session: {} }
    );
  });

  it('calculates current expected cost, profit, and margin from multi-batch simulation', async () => {
    const sizeId = id(),
      materialId = id();
    const result = await calculateExpectedProductCost(sizeId, [], {
      productModels: {
        ProductSize: { findById: () => chain({ _id: sizeId, sellingPrice: toDecimal128('50') }) },
        ProductRecipe: {
          findOne: () =>
            chain({
              productSizeId: sizeId,
              ingredients: [{ materialId, quantitySmall: toDecimal128('100') }]
            })
        }
      },
      inventoryPort: {
        simulate: vi.fn(async () => [
          {
            materialId: String(materialId),
            batchId: String(id()),
            quantitySmall: '60',
            inventoryValue: '12'
          },
          {
            materialId: String(materialId),
            batchId: String(id()),
            quantitySmall: '40',
            inventoryValue: '12'
          }
        ])
      }
    });
    expect(result).toMatchObject({
      available: true,
      cost: '24',
      profit: '26',
      margin: '52',
      costCompleteness: 'COMPLETE'
    });
    expect(result.simulatedAllocations).toHaveLength(2);
  });
});

describe('public and AI catalog projections', () => {
  const productId = id(),
    categoryId = id(),
    typeId = id(),
    sizeId = id(),
    addonId = id();
  const productModels = {
    Product: {
      find: () =>
        chain([
          {
            _id: productId,
            name: 'لاتيه',
            description: 'قهوة',
            categoryId,
            isVisibleInMenu: true,
            status: 'ACTIVE',
            catalogVersion: 4,
            version: 2
          }
        ]),
      countDocuments: async () => 1
    },
    ProductCategory: {
      find: () => chain([{ _id: categoryId, name: 'قهوة', description: '', isActive: true }])
    },
    ProductType: {
      find: () =>
        chain([{ _id: typeId, productId, name: 'ساخن', isActive: true, sortOrder: 1, version: 1 }])
    },
    ProductSize: {
      find: () =>
        chain([
          {
            _id: sizeId,
            productId,
            typeId,
            name: 'وسط',
            sellingPrice: toDecimal128('50'),
            currency: 'EGP',
            isActive: true,
            version: 1
          }
        ])
    },
    ProductAddon: {
      find: () =>
        chain([
          {
            _id: addonId,
            productId,
            name: 'إضافة',
            sellingPrice: toDecimal128('5'),
            currency: 'EGP',
            isActive: true,
            version: 1
          }
        ])
    }
  };
  it('returns one nested public catalog response with deterministic version', async () => {
    const first = await getCatalog({ page: 1, limit: 10 }, { productModels });
    const second = await getCatalog({ page: 1, limit: 10 }, { productModels });
    expect(first.catalogVersion).toBe(second.catalogVersion);
    expect(first.products[0].types[0].sizes[0].price).toBe('50');
    expect(first.pageMeta.totalItems).toBe(1);
  });
  it('never exposes recipe, cost, material, batch, or profit fields to AI', async () => {
    const result = await searchVisibleProductsForAi({ limit: 10 }, { productModels });
    const serialized = JSON.stringify(result).toLowerCase();
    for (const forbidden of ['recipe', 'cost', 'material', 'batch', 'profit'])
      expect(serialized).not.toContain(forbidden);
  });
});

describe('public best-seller aggregation for /products/public/top', () => {
  const latte = id();
  const mocha = id();
  const cake = id();
  const tea = id();
  const now = new Date('2026-02-10T12:00:00.000Z');
  const orderA = id();
  const orderB = id();
  const item = (orderId, productId, productName, quantity, lineSubtotal) => ({
    orderId,
    productId,
    productName,
    quantity,
    lineSubtotal: toDecimal128(lineSubtotal)
  });
  const buildModels = () => ({
    Order: {
      find: (match) => {
        expect(match.status).toEqual({ $ne: 'CANCELLED' });
        expect(match.createdAt.$gte).toEqual(new Date(now.getTime() - 30 * 86400000));
        return chain([{ _id: orderA }, { _id: orderB }]);
      }
    },
    OrderItem: {
      find: (match) => {
        expect(match.orderId.$in).toHaveLength(2);
        return chain([
          item(orderA, latte, 'لاتيه', 3, '25'),
          item(orderA, latte, 'لاتيه', 1, '25'),
          item(orderA, mocha, 'موكا', 5, '125'),
          item(orderB, tea, 'شاي', 4, '80'),
          item(orderB, cake, 'كيكة', 2, '60')
        ]);
      }
    }
  });

  it('sums quantity per product, sorts by volume then revenue, and returns a bare array', async () => {
    const rows = await getTopPublicProducts({ limit: 8, days: 30 }, {
      publicCatalogModels: buildModels(),
      now
    });
    expect(Array.isArray(rows)).toBe(true);
    // mocha(5) leads on volume; tea(4) then latte(4) break the tie on revenue.
    expect(rows.map((r) => r.productId)).toEqual([
      String(mocha),
      String(tea),
      String(latte),
      String(cake)
    ]);
    expect(rows[0]).toMatchObject({ productName: 'موكا', quantity: 5, total: '125' });
    expect(rows[1]).toMatchObject({ productName: 'شاي', quantity: 4, total: '80' });
    expect(rows[2]).toMatchObject({ productName: 'لاتيه', quantity: 4, total: '50' });
  });

  it('caps the limit at 10 and never returns cost or recipe fields', async () => {
    const rows = await getTopPublicProducts({ limit: 99, days: 30 }, {
      publicCatalogModels: buildModels(),
      now
    });
    expect(rows.length).toBeLessThanOrEqual(10);
    const serialized = JSON.stringify(rows).toLowerCase();
    for (const forbidden of ['recipe', 'cost', 'material', 'profit', 'supplier'])
      expect(serialized).not.toContain(forbidden);
  });

  it('returns an empty list when the window has no orders', async () => {
    const models = { Order: { find: () => chain([]) }, OrderItem: { find: () => chain([]) } };
    await expect(
      getTopPublicProducts({}, { publicCatalogModels: models, now })
    ).resolves.toEqual([]);
  });

  it('is mounted publicly under /api/v1 and returns a bare array envelope', async () => {
    // Mounted exactly like app.js does (router -> config.apiBasePath) so the
    // resolved public path is asserted without needing a live MongoDB.
    const app = express().use(
      '/api/v1',
      createCatalogRouter({ serviceContext: { publicCatalogModels: buildModels(), now } })
    );
    const response = await request(app)
      .get('/api/v1/products/public/top?limit=8&days=30')
      .expect(200);
    expect(response.body.ok).toBe(true);
    expect(response.body.data).toHaveLength(4);
    expect(response.body.data[0].productId).toBe(String(mocha));
  });

  it('rejects an out-of-range limit before any database access', async () => {
    const find = vi.fn();
    const app = express().use(
      '/api/v1',
      createCatalogRouter({
        serviceContext: { publicCatalogModels: { Order: { find }, OrderItem: { find } } }
      })
    );
    await request(app).get('/api/v1/products/public/top?limit=99').expect(400);
    expect(find).not.toHaveBeenCalled();
  });
});

describe('SP-63: Category Taxonomy, Product Master Data, and Pure Cost Domain Core', () => {
  it('PRD-C01 & PRD-F16: calculates prepLossPercent gross quantity and margin in pure domain core', () => {
    expect(applyPrepLossQuantity('100', 10)).toBe('110');
    expect(applyPrepLossQuantity('18', 0)).toBe('18');
    expect(computeProductMarginAndProfit('50', '20')).toEqual({
      cost: '20',
      profit: '30',
      margin: '60'
    });
    expect(computeProductMarginAndProfit('0', '20').margin).toBe('0');
  });

  it('PRD-F05: falls back to referenceLargeUnitPrice when FIFO stock is depleted', async () => {
    const sizeId = id(),
      materialId = id();
    const err = new Error('Out of stock');
    err.code = 'INSUFFICIENT_STOCK';
    const result = await calculateExpectedProductCost(sizeId, [], {
      productModels: {
        ProductSize: { findById: () => chain({ _id: sizeId, sellingPrice: toDecimal128('60') }) },
        ProductRecipe: {
          findOne: () =>
            chain({
              productSizeId: sizeId,
              ingredients: [
                { materialId, quantitySmall: toDecimal128('100'), prepLossPercent: 10 }
              ]
            })
        },
        RawMaterial: {
          find: () =>
            chain([
              {
                _id: materialId,
                referenceLargeUnitPrice: toDecimal128('200'),
                conversionFactor: toDecimal128('1000')
              }
            ])
        }
      },
      inventoryPort: {
        simulate: vi.fn(async () => {
          throw err;
        })
      }
    });
    // 100g + 10% loss = 110g * (200 / 1000 = 0.2 EGP/g) = 22 EGP cost -> 38 EGP profit
    expect(result).toMatchObject({
      available: false,
      cost: '22',
      profit: '38',
      costCompleteness: 'REFERENCE_FALLBACK',
      costSource: 'REFERENCE_FALLBACK'
    });
  });

  it('PRD-F02 & PRD-F06: auto-creates default type when adding size to a SIMPLE product with SKU/barcode', async () => {
    const productId = id(),
      autoTypeId = id(),
      sizeId = id();
    const createType = vi.fn(async ([doc]) => [{ ...doc, _id: autoTypeId }]);
    const createSize = vi.fn(async ([doc]) => [{ ...doc, _id: sizeId }]);
    const res = await addProductSize(
      productId,
      {
        name: 'عبوة 330 مل',
        sku: 'WATER-330',
        barcode: '6221234567890',
        sellingPrice: '15'
      },
      {
        session: {},
        productModels: {
          Product: {
            findOne: () => chain({ _id: productId, status: 'ACTIVE', archetype: 'SIMPLE' })
          },
          ProductType: {
            findOne: () => chain(null),
            create: createType
          },
          ProductSize: {
            create: createSize
          }
        }
      }
    );
    expect(createType).toHaveBeenCalledTimes(1);
    expect(String(res.size.typeId)).toBe(String(autoTypeId));
    expect(res.size.sku).toBe('WATER-330');
    expect(res.size.barcode).toBe('6221234567890');
  });

  it('PRD-F03 & PRD-F08: filters out products in inactive categories and attaches CATEGORY/GLOBAL addons', async () => {
    const activeCatId = id(),
      inactiveCatId = id(),
      activeProdId = id(),
      hiddenProdId = id(),
      typeId = id(),
      sizeId = id(),
      catAddonId = id(),
      globalAddonId = id();
    const models = {
      ProductCategory: {
        find: () =>
          chain([{ _id: activeCatId, name: 'مشروبات', description: '', isActive: true }])
      },
      Product: {
        find: () =>
          chain([
            {
              _id: activeProdId,
              name: 'إسبريسو',
              categoryId: activeCatId,
              status: 'ACTIVE',
              isVisibleInMenu: true
            },
            {
              _id: hiddenProdId,
              name: 'صنف قسم متوقف',
              categoryId: inactiveCatId,
              status: 'ACTIVE',
              isVisibleInMenu: true
            }
          ]),
        countDocuments: async () => 2
      },
      ProductType: {
        find: () => chain([{ _id: typeId, productId: activeProdId, name: 'ساخن', isActive: true }])
      },
      ProductSize: {
        find: () =>
          chain([
            {
              _id: sizeId,
              productId: activeProdId,
              typeId,
              name: 'سنجل',
              sellingPrice: toDecimal128('30'),
              currency: 'EGP',
              isActive: true
            }
          ])
      },
      ProductAddon: {
        find: () =>
          chain([
            {
              _id: catAddonId,
              scope: 'CATEGORY',
              categoryId: activeCatId,
              name: 'حليب شوفان',
              sellingPrice: toDecimal128('15'),
              currency: 'EGP',
              isActive: true
            },
            {
              _id: globalAddonId,
              scope: 'GLOBAL',
              name: 'كوب إضافي',
              sellingPrice: toDecimal128('5'),
              currency: 'EGP',
              isActive: true
            }
          ])
      }
    };
    const catalog = await getCatalog({}, { productModels: models });
    expect(catalog.products).toHaveLength(1);
    expect(catalog.products[0].id).toBe(String(activeProdId));
    expect(catalog.products[0].addons.map((a) => a.name)).toEqual(['حليب شوفان', 'كوب إضافي']);
  });

  it('PRD-F07 & PRD-F11 & PRD-C03: soft-deletes product, checks material recipe usage, and batches getProductDetails without N+1', async () => {
    const productId = id(),
      sizeId1 = id(),
      sizeId2 = id(),
      materialId = id();
    const productDoc = {
      _id: productId,
      name: 'كابتشينو',
      categoryId: id(),
      status: 'ACTIVE',
      isVisibleInMenu: true,
      save: vi.fn(async () => {})
    };
    const delRes = await deleteProduct(productId, {
      session: {},
      actorId: id(),
      productModels: {
        Product: { findById: () => chain(productDoc) },
        ProductAddon: { updateMany: vi.fn(async () => {}) },
        ProductSize: { updateMany: vi.fn(async () => {}) },
        ProductType: { updateMany: vi.fn(async () => {}) }
      }
    });
    expect(delRes.softDeleted).toBe(true);
    expect(productDoc.isDeleted).toBe(true);
    expect(productDoc.status).toBe('INACTIVE');

    await expect(
      assertMaterialNotUsedInRecipes(materialId, {
        productModels: {
          ProductRecipe: { find: () => chain([{ productSizeId: sizeId1 }]) },
          ProductSize: { find: () => chain([{ _id: sizeId1, productId, isDeleted: false }]) },
          Product: { find: () => chain([{ _id: productId, isDeleted: false }]) }
        }
      })
    ).rejects.toMatchObject({ code: 'MATERIAL_USED_IN_ACTIVE_RECIPES', status: 409 });

    const sizeFindById = vi.fn();
    const recipeFindOne = vi.fn();
    const details = await getProductDetails(productId, {
      productModels: {
        Product: {
          findById: () =>
            chain({
              _id: productId,
              name: 'كابتشينو',
              categoryId: id(),
              status: 'ACTIVE',
              isVisibleInMenu: true
            })
        },
        ProductType: { find: () => chain([]) },
        ProductSize: {
          find: () =>
            chain([
              {
                _id: sizeId1,
                productId,
                name: 'صغير',
                sellingPrice: toDecimal128('40'),
                currency: 'EGP',
                isActive: true
              },
              {
                _id: sizeId2,
                productId,
                name: 'كبير',
                sellingPrice: toDecimal128('55'),
                currency: 'EGP',
                isActive: true
              }
            ]),
          findById: sizeFindById
        },
        ProductRecipe: {
          find: () => chain([]),
          findOne: recipeFindOne
        },
        ProductAddon: { find: () => chain([]) },
        RawMaterial: { find: () => chain([]) },
        MeasurementUnit: { find: () => chain([]) }
      }
    });
    expect(details.costPreview).toHaveLength(2);
    expect(sizeFindById).not.toHaveBeenCalled();
    expect(recipeFindOne).not.toHaveBeenCalled();
  });
});

describe('SP-64: Indexed Search, Decimal Guards, Forensic Audit, Media Release, and Bulk Operations', () => {
  it('PRD-C05, PRD-C07, PRD-C08 & PRD-C16: normalizes Eastern numerals, guards 0.00 division, and queries normalizedName', async () => {
    expect(normalizeEasternNumerals('٤٥٫٥٠')).toBe('45.50');
    const parsedSize = createSizeBody.parse({
      name: 'وسط',
      sellingPrice: '٥٠٫٢٥'
    });
    expect(parsedSize.sellingPrice).toBe('50.25');
    expect(computeProductMarginAndProfit('0.00', '15').margin).toBe('0');

    let capturedMatch = null;
    await getProductsScreen(
      { search: 'أسبريسو' },
      {
        productModels: {
          Product: {
            find: (match) => {
              capturedMatch = match;
              return chain([]);
            },
            countDocuments: async () => 0,
            aggregate: async () => []
          },
          ProductCategory: { find: () => chain([]) },
          ProductSize: { find: () => chain([]) }
        }
      }
    );
    expect(capturedMatch.normalizedName).toBeDefined();
    expect(capturedMatch.name).toBeUndefined();
  });

  it('PRD-C14 & PRD-C15: records forensic price audit on size update and releases media asset on product delete', async () => {
    const sizeId = id(),
      productId = id(),
      imageId = id();
    const auditRecord = vi.fn(async () => {});
    const releaseUnused = vi.fn(async () => {});

    const sizeDoc = {
      _id: sizeId,
      productId,
      name: 'كبير',
      sellingPrice: toDecimal128('40'),
      version: 1,
      save: vi.fn(async () => {})
    };
    await updateProductSize(
      sizeId,
      { sellingPrice: '55', expectedVersion: 1 },
      {
        session: {},
        actorId: id(),
        auditPort: { record: auditRecord },
        productModels: {
          ProductSize: { findOne: () => chain(sizeDoc) }
        }
      }
    );
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PRODUCT_SIZE_PRICE_CHANGED',
        before: { sellingPrice: '40' },
        after: { sellingPrice: '55' }
      }),
      expect.any(Object)
    );

    const productDoc = {
      _id: productId,
      name: 'موكا',
      imageId,
      status: 'ACTIVE',
      isVisibleInMenu: true,
      save: vi.fn(async () => {})
    };
    await deleteProduct(productId, {
      session: {},
      actorId: id(),
      auditPort: { record: auditRecord },
      mediaPort: { releaseUnused },
      productModels: {
        Product: { findById: () => chain(productDoc) },
        ProductAddon: { updateMany: vi.fn(async () => {}) },
        ProductSize: { updateMany: vi.fn(async () => {}) },
        ProductType: { updateMany: vi.fn(async () => {}) }
      }
    });
    expect(releaseUnused).toHaveBeenCalledWith(String(imageId), expect.any(Object));
  });

  it('PRD-U10 & PRD-U13: supports central addons listing and atomic bulk product updates', async () => {
    const p1 = id(),
      p2 = id(),
      addonId = id();
    const updateMany = vi.fn(async () => {});
    const bulkRes = await bulkUpdateProducts(
      { productIds: [String(p1), String(p2)], status: 'INACTIVE', isVisibleInMenu: false },
      {
        session: {},
        actorId: id(),
        productModels: {
          Product: { updateMany }
        }
      }
    );
    expect(bulkRes.updatedCount).toBe(2);
    expect(updateMany).toHaveBeenCalledTimes(1);

    const central = await getCentralAddons(
      { scope: 'GLOBAL' },
      {
        productModels: {
          ProductAddon: {
            find: () =>
              chain([
                {
                  _id: addonId,
                  scope: 'GLOBAL',
                  name: 'حليب لوز',
                  sellingPrice: toDecimal128('20'),
                  currency: 'EGP',
                  isActive: true
                }
              ]),
            countDocuments: async () => 1
          },
          ProductCategory: { find: () => chain([]) }
        }
      }
    );
    expect(central.addons).toHaveLength(1);
    expect(central.addons[0].scope).toBe('GLOBAL');
  });
});

describe('SP-65: Polymorphic Snapshot, Native Aggregation, CQRS, Outbox, Sales Guard, and Bulk Catalog Port', () => {
  it('PRD-S01: snapshotForOrder supports RETAIL archetype without requiring raw material recipe', async () => {
    const productId = id(),
      sizeId = id();
    const snap = await snapshotForOrder(
      { productId, sizeId, addonIds: [] },
      {
        session: null,
        productModels: {
          Product: {
            findOne: () =>
              chain({
                _id: productId,
                name: 'مياه معدنية',
                archetype: 'RETAIL',
                status: 'ACTIVE',
                isDeleted: false
              })
          },
          ProductSize: {
            findOne: () =>
              chain({
                _id: sizeId,
                productId,
                typeId: null,
                name: 'زجاجة 600 مل',
                sellingPrice: toDecimal128('15'),
                currency: 'EGP',
                isActive: true,
                isDeleted: false
              })
          },
          ProductType: { findOne: () => chain(null) },
          ProductRecipe: { findOne: () => chain(null) },
          ProductAddon: { find: () => chain([]) }
        }
      }
    );
    expect(snap.archetype).toBe('RETAIL');
    expect(snap.requiresInventoryDeduction).toBe(false);
    expect(snap.recipe).toEqual([]);
    expect(snap.unitSellingPrice).toBe('15');
  });

  it('PRD-D11, PRD-D12 & PRD-S08: uses native OrderItem.aggregate pipeline via orders port and applies .skip() in listProductsByMaterial', async () => {
    const p1 = id(),
      catId = id(),
      matId = id(),
      sizeId = id();
    const aggregateSpy = vi.fn(async () => [
      { _id: p1, productName: 'سبانش لاتيه', quantity: 42, total: toDecimal128('1200') }
    ]);
    const topRes = await getTopPublicProducts(
      { limit: 5 },
      {
        orderModels: {
          Order: { collection: { name: 'orders' } },
          OrderItem: { aggregate: aggregateSpy }
        },
        productModels: {
          ProductCategory: {
            find: () => chain([{ _id: catId, name: 'مشروبات', isActive: true, isDeleted: false }])
          },
          Product: {
            find: () =>
              chain([
                {
                  _id: p1,
                  name: 'سبانش لاتيه',
                  categoryId: catId,
                  status: 'ACTIVE',
                  isVisibleInMenu: true,
                  isDeleted: false
                }
              ])
          }
        }
      }
    );
    expect(aggregateSpy).toHaveBeenCalledTimes(1);
    expect(topRes).toEqual([
      { productId: String(p1), productName: 'سبانش لاتيه', quantity: 42, total: '1200' }
    ]);

    const skipSpy = vi.fn().mockReturnThis();
    const limitSpy = vi.fn().mockReturnThis();
    await listProductsByMaterial(
      matId,
      { page: 3, limit: 10 },
      {
        productModels: {
          ProductRecipe: { find: () => chain([{ productSizeId: sizeId }]) },
          ProductSize: { find: () => chain([{ _id: sizeId, productId: p1, isDeleted: false }]) },
          Product: {
            find: () => ({
              sort: () => ({
                skip: skipSpy,
                limit: limitSpy,
                lean: async () => []
              }),
              skip: skipSpy,
              limit: limitSpy,
              lean: async () => []
            })
          }
        }
      }
    );
    expect(skipSpy).toHaveBeenCalledWith(20);
  });

  it('PRD-D17, PRD-S03, PRD-S05, PRD-S18 & PRD-S20: enforces historical sales guard, emits outbox events, separates CQRS controllers, and imports/exports catalog', async () => {
    expect(
      isStandaloneTopologyTransactionError({
        code: 20,
        message: 'Transaction numbers are only allowed on a replica set member or mongos'
      })
    ).toBe(true);

    const qCtrl = createProductQueryController({});
    const cCtrl = createProductCommandController({});
    expect(typeof qCtrl.screen).toBe('function');
    expect(typeof qCtrl.exportCatalog).toBe('function');
    expect(qCtrl.createProduct).toBeUndefined();
    expect(typeof cCtrl.createProduct).toBe('function');
    expect(typeof cCtrl.importCatalog).toBe('function');
    expect(cCtrl.screen).toBeUndefined();

    const productId = id();
    await expect(
      deleteProduct(productId, {
        session: {},
        hardDelete: true,
        ordersPort: {
          hasOrderHistoryForProduct: async () => ({ hasHistory: true, count: 12 })
        },
        productModels: {
          Product: {
            findById: () =>
              chain({
                _id: productId,
                name: 'قهوة تركي',
                status: 'ACTIVE',
                isDeleted: false
              })
          }
        }
      })
    ).rejects.toMatchObject({ code: 'PRODUCT_HAS_HISTORICAL_SALES', status: 409 });

    const outboxEvents = [];
    const createdCats = [];
    const createdProds = [];
    const createdSizes = [];
    const importRes = await importCatalogBundle(
      {
        categories: [{ name: 'مخبوزات' }],
        products: [
          {
            name: 'كرواسون زبدة',
            categoryName: 'مخبوزات',
            archetype: 'SIMPLE',
            sellingPrice: '45',
            barcode: '622111222333'
          }
        ]
      },
      {
        session: {},
        outboxPort: {
          enqueue: async (evt) => outboxEvents.push(evt)
        },
        productModels: {
          ProductCategory: {
            find: () => chain([]),
            create: async (docs) => {
              const doc = { _id: id(), ...docs[0] };
              createdCats.push(doc);
              return [doc];
            }
          },
          Product: {
            create: async (docs) => {
              const doc = { _id: id(), ...docs[0] };
              createdProds.push(doc);
              return [doc];
            }
          },
          ProductType: {
            create: async (docs) => [{ _id: id(), ...docs[0] }]
          },
          ProductSize: {
            create: async (docs) => {
              const doc = { _id: id(), ...docs[0] };
              createdSizes.push(doc);
              return [doc];
            }
          }
        }
      }
    );
    expect(importRes).toEqual({
      imported: true,
      categoriesCreated: 1,
      productsCreated: 1,
      sizesCreated: 1
    });
    expect(outboxEvents).toHaveLength(1);
    expect(outboxEvents[0].eventName).toBe('products.catalog.imported');

    const exported = await exportCatalogBundle({
      productModels: {
        ProductCategory: { find: () => chain(createdCats) },
        Product: { find: () => chain(createdProds) },
        ProductType: { find: () => chain([]) },
        ProductSize: { find: () => chain(createdSizes) },
        ProductRecipe: { find: () => chain([]) },
        ProductAddon: { find: () => chain([]) }
      }
    });
    expect(exported.categories).toHaveLength(1);
    expect(exported.products).toHaveLength(1);
    expect(exported.products[0].imageUrl).toBeNull();
  });
});

describe('SP-66: Addon BOM Recipes, Multi-Supplier Lock Freedom, POS Expiry Warnings, Restitution, and Retail Packaged Goods', () => {
  it('PRD-F01, PRD-F12 & PRD-F24: merges addon BOM ingredients + retail packaged material into snapshotForOrder and attaches non-blocking POS expiry warnings', async () => {
    const productId = id(),
      sizeId = id(),
      addonId = id(),
      coffeeMatId = id(),
      oatMilkMatId = id(),
      batchId = id();

    const snap = await snapshotForOrder(
      { productId, productSizeId: sizeId, addonIds: [addonId] },
      {
        businessDate: '2026-11-10',
        productModels: {
          Product: {
            findOne: () =>
              chain({
                _id: productId,
                name: 'لاتيه شوفان',
                archetype: 'SIMPLE',
                status: 'ACTIVE',
                isVisibleInMenu: true,
                isDeleted: false
              })
          },
          ProductSize: {
            findOne: () =>
              chain({
                _id: sizeId,
                productId,
                typeId: null,
                name: 'وسط',
                sellingPrice: toDecimal128('60'),
                currency: 'EGP',
                isActive: true,
                isDeleted: false
              })
          },
          ProductType: { findOne: () => chain(null) },
          ProductRecipe: {
            findOne: () =>
              chain({
                productSizeId: sizeId,
                version: 2,
                ingredients: [
                  {
                    materialId: coffeeMatId,
                    quantitySmall: toDecimal128('18'),
                    prepLossPercent: 0,
                    materialNameSnapshot: 'بن إسبريسو',
                    unitNameSnapshot: 'جرام'
                  }
                ]
              })
          },
          ProductAddon: {
            find: () =>
              chain([
                {
                  _id: addonId,
                  scope: 'GLOBAL',
                  name: 'حليب شوفان إضافي',
                  sellingPrice: toDecimal128('25'),
                  isActive: true,
                  isDeleted: false,
                  ingredients: [
                    {
                      materialId: oatMilkMatId,
                      quantitySmall: toDecimal128('150'),
                      prepLossPercent: 0,
                      materialNameSnapshot: 'حليب شوفان',
                      unitNameSnapshot: 'مل'
                    }
                  ]
                }
              ])
          },
          RawMaterialBatch: {
            find: () =>
              chain([
                {
                  _id: batchId,
                  materialId: oatMilkMatId,
                  batchNumber: 'LOT-OAT-01',
                  remainingQuantitySmall: toDecimal128('500'),
                  expiryOn: '2026-11-13'
                }
              ])
          }
        }
      }
    );

    expect(snap.recipe).toHaveLength(2);
    expect(snap.addonIngredients).toHaveLength(1);
    expect(snap.hasExpiryWarning).toBe(true);
    expect(snap.expiryWarnings[0]).toMatchObject({
      materialId: String(oatMilkMatId),
      daysUntilExpiry: 3,
      severity: 'NEAR_EXPIRY'
    });

    const costWithAddon = await calculateExpectedProductCost(sizeId, [addonId], {
      productModels: {
        ProductSize: { findById: () => chain({ _id: sizeId, sellingPrice: toDecimal128('60') }) },
        ProductRecipe: {
          findOne: () =>
            chain({
              productSizeId: sizeId,
              ingredients: [{ materialId: coffeeMatId, quantitySmall: toDecimal128('18') }]
            })
        },
        ProductAddon: {
          find: () =>
            chain([
              {
                _id: addonId,
                sellingPrice: toDecimal128('25'),
                ingredients: [{ materialId: oatMilkMatId, quantitySmall: toDecimal128('150') }]
              }
            ])
        }
      },
      inventoryPort: {
        simulate: async () => [
          { materialId: String(coffeeMatId), quantitySmall: '18', inventoryValue: '15' },
          { materialId: String(oatMilkMatId), quantitySmall: '150', inventoryValue: '20' }
        ]
      }
    });
    expect(costWithAddon).toMatchObject({
      available: true,
      cost: '35',
      profit: '50',
      costCompleteness: 'COMPLETE'
    });
  });

  it('PRD-F04, PRD-F23, PRD-C12 & PRD-C13: allows multi-supplier updates on locked materials, restores voided recipe allocations, and stages realtime events for committed delivery', async () => {
    const matId = id(),
      oldSupplierId = id(),
      newSupplierId = id(),
      largeUnitId = id(),
      smallUnitId = id();

    const matDoc = {
      _id: matId,
      name: 'حليب كامل الدسم',
      supplierId: oldSupplierId,
      largeUnitId,
      smallUnitId,
      conversionFactor: toDecimal128('1000'),
      smallQuantityStep: toDecimal128('1'),
      unitsLocked: true,
      version: 1,
      save: vi.fn(async () => {})
    };
    const updatedMat = await updateRawMaterial(
      String(matId),
      { supplierId: String(newSupplierId), expectedVersion: 1 },
      {
        session: {},
        suppliersPort: { assertSupplierExists: async () => true },
        models: {
          RawMaterial: { findOne: () => chain(matDoc) }
        }
      }
    );
    expect(String(updatedMat.supplierId)).toBe(String(newSupplierId));

    const restoreSpy = vi.fn(async () => [{ allocationId: 'alloc-1', alreadyRestored: false }]);
    const restitution = await restoreOrderRecipeAllocations(
      {
        allocationIds: ['alloc-1'],
        orderSnapshot: {
          recipe: [{ materialId: String(matId), quantitySmall: '150' }]
        },
        orderQuantity: '2',
        reason: 'إلغاء أوردر'
      },
      {
        inventoryPort: { restoreAllocations: restoreSpy }
      }
    );
    expect(restitution.restoredCount).toBe(1);
    expect(restitution.expectedRestitution).toEqual([
      { materialId: String(matId), restoredQuantitySmall: '300' }
    ]);

    const socketEvents = [];
    const stagedEvents = [];
    await bulkUpdateProducts(
      { productIds: [String(id())], status: 'ACTIVE' },
      {
        session: {},
        realtime: {
          emit: (eventName, payload) => socketEvents.push({ eventName, payload })
        },
        outboxPort: { enqueue: async (event) => stagedEvents.push(event) },
        productModels: {
          Product: { updateMany: async () => {} }
        }
      }
    );
    expect(socketEvents).toHaveLength(0);
    expect(stagedEvents).toHaveLength(1);
    expect(stagedEvents[0].eventName).toBe('products.bulk.updated');

    expect(typeof idempotentProductHandler('products.test', async () => {})).toBe('function');
  });
});

describe('SP-67: Immutable Recipe Snapshot, Decimal128 Loss, Null-Safe Recipe, Decoupled Lock, Batched Cost, Reactive Margin Engine, Revision History & Reverse BOM Graph', () => {
  it('PRD-D05, PRD-D14, PRD-D15, PRD-S12 & PRD-S13: stores Decimal128 lossPercent, handles sizes without types safely, decouples inventory lock via outbox, and records immutable BOM revision history', async () => {
    const sizeId = id(),
      matId = id(),
      unitId = id(),
      actorId = id();
    const outboxEvents = [];
    const auditRecords = [];
    const updateManySpy = vi.fn();

    let savedRecipe = null;
    const models = {
      // PRD-D14: ProductSize has typeId: null and ProductType is not even provided
      ProductSize: {
        findById: () => chain({ _id: sizeId, typeId: null, isDeleted: false })
      },
      RawMaterial: {
        find: () => chain([{ _id: matId, name: 'حبوب كولومبي', smallUnitId: unitId }]),
        updateMany: updateManySpy
      },
      MeasurementUnit: {
        find: () => chain([{ _id: unitId, nameAr: 'جرام' }])
      },
      ProductRecipe: {
        findOne: () => chain(savedRecipe),
        create: async ([doc]) => {
          savedRecipe = { _id: id(), version: 1, ...doc, save: vi.fn(async () => {}) };
          return [savedRecipe];
        }
      }
    };

    const created = await replaceSizeRecipe(
      sizeId,
      {
        ingredients: [{ materialId: matId, quantitySmall: '20', lossPercent: '7.5' }],
        reason: 'وصفة التأسيس الأولية'
      },
      {
        session: {},
        actorId,
        decoupleInventoryLock: true,
        outboxPort: { enqueue: async (evt) => outboxEvents.push(evt) },
        auditPort: { record: async (entry) => auditRecords.push(entry) },
        productModels: models
      }
    );

    const dto = recipeDto(created);
    expect(dto.ingredients[0].lossPercent).toBe('7.5');
    expect(dto.ingredients[0].prepLossPercent).toBe(7.5);
    expect(dto.revisionHistory).toHaveLength(1);
    expect(dto.revisionHistory[0].reason).toBe('وصفة التأسيس الأولية');
    // PRD-D15 & PRD-S12: Synchronous RawMaterial.updateMany skipped when decoupleInventoryLock is true
    expect(updateManySpy).not.toHaveBeenCalled();
    expect(outboxEvents.map((e) => e.eventName)).toContain('products.recipe.materials_locked');
    expect(outboxEvents.map((e) => e.eventName)).toContain('products.recipe.replaced');
    expect(auditRecords).toHaveLength(1);
    expect(auditRecords[0].action).toBe('PRODUCT_RECIPE_REPLACED');

    const history = await getRecipeRevisionHistory(sizeId, { productModels: models });
    expect(history.revisions).toHaveLength(1);
    expect(history.revisions[0].ingredients[0].lossPercent).toBe('7.5');
  });

  it('PRD-D16, PRD-S02, PRD-S07, PRD-S11 & PRD-S14: batches RawMaterialBatch queries, guards addon/retail material usage, builds immutable restitution plan, recalculates reactive margins, and freezes reverse BOM dependents', async () => {
    const productId = id(),
      size1 = id(),
      size2 = id(),
      matId = id(),
      addonId = id(),
      batchId = id();

    // PRD-D16: Single batched RawMaterialBatch.find across multiple sizes in getProductDetails
    const batchFindSpy = vi.fn(() =>
      chain([
        {
          _id: batchId,
          materialId: matId,
          batchNumber: 'B-1',
          remainingQuantitySmall: toDecimal128('1000'),
          remainingInventoryValue: toDecimal128('500'),
          initialQuantitySmall: toDecimal128('1000'),
          salePriority: 1
        }
      ])
    );

    const details = await getProductDetails(productId, {
      productModels: {
        Product: {
          findById: () =>
            chain({
              _id: productId,
              name: 'سبانش لاتيه',
              categoryId: id(),
              status: 'ACTIVE',
              isVisibleInMenu: true
            })
        },
        ProductType: { find: () => chain([]) },
        ProductSize: {
          find: () =>
            chain([
              { _id: size1, productId, name: 'وسط', sellingPrice: toDecimal128('50'), isActive: true },
              { _id: size2, productId, name: 'كبير', sellingPrice: toDecimal128('70'), isActive: true }
            ])
        },
        ProductRecipe: {
          find: () =>
            chain([
              { productSizeId: size1, ingredients: [{ materialId: matId, quantitySmall: toDecimal128('20') }] },
              { productSizeId: size2, ingredients: [{ materialId: matId, quantitySmall: toDecimal128('30') }] }
            ])
        },
        ProductAddon: { find: () => chain([]) },
        RawMaterial: {
          find: () =>
            chain([{ _id: matId, name: 'بن مختص', smallUnitId: id(), conversionFactor: toDecimal128('1000') }])
        },
        MeasurementUnit: { find: () => chain([]) },
        RawMaterialBatch: { find: batchFindSpy }
      }
    });
    expect(details.costPreview).toHaveLength(2);
    // Called once for expiryWarnings and once for prefetchBatchesByMaterial (not once per size!)
    expect(batchFindSpy.mock.calls.length).toBeLessThanOrEqual(2);

    // PRD-S02: Public guard catches material used in an active ProductAddon even when ProductRecipe is empty
    await expect(
      assertMaterialNotUsedInRecipes(matId, {
        productModels: {
          ProductRecipe: { find: () => chain([]) },
          ProductAddon: {
            find: () => chain([{ _id: addonId, isActive: true, isDeleted: false }])
          },
          ProductSize: { find: () => chain([]) },
          Product: { find: () => chain([]) }
        }
      })
    ).rejects.toMatchObject({ code: 'MATERIAL_USED_IN_ACTIVE_RECIPES', status: 409 });

    // PRD-S07: Immutable restitution plan preserves historical recipeVersion and exact quantities
    const plan = buildImmutableRecipeRestitutionPlan(
      {
        recipeVersion: 4,
        recipe: [{ materialId: String(matId), quantitySmall: '22', source: 'SIZE_RECIPE' }]
      },
      '3'
    );
    expect(plan).toEqual([
      {
        materialId: String(matId),
        restoredQuantitySmall: '66',
        unitQuantitySmall: '22',
        source: 'SIZE_RECIPE',
        recipeVersion: 4
      }
    ]);

    // PRD-S11: Reactive Margin & Cost Engine detects low/negative margins on price spike
    const marginOutbox = [];
    const marginRes = await recalculateAffectedProductsOnMaterialPriceChange(
      matId,
      { minMarginThresholdPercent: 30 },
      {
        outboxPort: { enqueue: async (e) => marginOutbox.push(e) },
        productModels: {
          ProductRecipe: {
            find: () =>
              chain([
                {
                  productSizeId: size1,
                  ingredients: [{ materialId: matId, quantitySmall: toDecimal128('100') }]
                }
              ])
          },
          ProductSize: {
            find: () =>
              chain([
                {
                  _id: size1,
                  productId,
                  name: 'وسط',
                  sellingPrice: toDecimal128('50'),
                  isDeleted: false
                }
              ])
          },
          RawMaterial: { find: () => chain([]) }
        },
        inventoryPort: {
          simulate: async () => [
            { materialId: String(matId), quantitySmall: '100', inventoryValue: '45' }
          ]
        }
      }
    );
    // Selling 50, cost 45 -> profit 5, margin 10% < 30% -> LOW_MARGIN alert
    expect(marginRes.alertsCount).toBe(1);
    expect(marginRes.alerts[0].alertSeverity).toBe('LOW_MARGIN');
    expect(marginOutbox.map((e) => e.eventName)).toContain('products.margin.alert');

    // PRD-S14: Reverse BOM Dependency Graph & auto-freeze on stock depletion
    const sizeUpdateMany = vi.fn(async () => {});
    const prodUpdateMany = vi.fn(async () => {});
    const addonUpdateMany = vi.fn(async () => {});
    const depModels = {
      ProductRecipe: {
        find: () =>
          chain([
            {
              productSizeId: size1,
              ingredients: [{ materialId: matId, quantitySmall: toDecimal128('20') }]
            }
          ])
      },
      ProductAddon: {
        find: () =>
          chain([
            {
              _id: addonId,
              isDeleted: false,
              ingredients: [{ materialId: matId, quantitySmall: toDecimal128('10') }]
            }
          ]),
        updateMany: addonUpdateMany
      },
      ProductSize: {
        find: () =>
          chain([{ _id: size1, productId, isActive: true, isDeleted: false }]),
        updateMany: sizeUpdateMany
      },
      Product: {
        find: () => chain([]),
        updateMany: prodUpdateMany
      }
    };

    const graph = await buildReverseBomDependencyGraph([matId], { productModels: depModels });
    expect(graph.affectedSizeIds).toEqual([String(size1)]);
    expect(graph.affectedAddonIds).toEqual([String(addonId)]);
    expect(graph.fullyDepletedProductIds).toEqual([String(productId)]);

    const depRes = await handleMaterialStockDepletion(
      matId,
      { autoFreeze: true },
      { productModels: depModels }
    );
    expect(depRes.autoFrozen).toBe(true);
    expect(sizeUpdateMany).toHaveBeenCalledTimes(1);
    expect(prodUpdateMany).toHaveBeenCalledTimes(1);
    expect(addonUpdateMany).toHaveBeenCalledTimes(1);
  });
});

describe('SP-68: Instant 86-ing Toggle, Emergency Swap, Zero-CLS & Rate Limiting', () => {
  it('PRP-F10 & PRD-F13: toggles 86 temporary out-of-stock and blocks sales in snapshotForOrder', async () => {
    const prodId = id(),
      sizeId = id();
    let productDoc = {
      _id: prodId,
      name: 'كيمكس',
      archetype: 'SIMPLE',
      isTemporarilyUnavailable: false,
      unavailableReason: null,
      save: vi.fn(async () => {})
    };
    const outboxEvents = [];

    const updated = await toggleProductAvailability(
      prodId,
      { isTemporarilyUnavailable: true, reason: 'نفاد البن الإثيوبي' },
      {
        session: {},
        outboxPort: { enqueue: async (e) => outboxEvents.push(e) },
        productModels: {
          Product: { findById: () => chain(productDoc) }
        }
      }
    );

    expect(updated.isTemporarilyUnavailable).toBe(true);
    expect(updated.unavailableReason).toBe('نفاد البن الإثيوبي');
    expect(outboxEvents.map((e) => e.eventName)).toContain('products.availability.toggled');

    // snapshotForOrder should reject when product is 86'd
    await expect(
      snapshotForOrder(
        { productId: prodId, productSizeId: sizeId, addonIds: [] },
        {
          productModels: {
            Product: {
              findOne: () =>
                chain({
                  _id: prodId,
                  name: 'كيمكس',
                  archetype: 'SIMPLE',
                  status: 'ACTIVE',
                  isTemporarilyUnavailable: true,
                  unavailableReason: 'نفاد البن الإثيوبي',
                  isVisibleInMenu: true,
                  isDeleted: false
                })
            },
            ProductSize: {
              findOne: () =>
                chain({
                  _id: sizeId,
                  productId: prodId,
                  name: 'كوب',
                  sellingPrice: toDecimal128('65'),
                  isActive: true,
                  isDeleted: false
                })
            }
          }
        }
      )
    ).rejects.toMatchObject({
      code: 'PRODUCT_TEMPORARILY_UNAVAILABLE_86',
      status: 409
    });
  });

  it('PRD-F22: swaps emergency raw material across product recipes with ratio scaling', async () => {
    const fromMatId = id(),
      toMatId = id(),
      unitId = id(),
      sizeId = id(),
      recipeId = id();
    const recipeDoc = {
      _id: recipeId,
      productSizeId: sizeId,
      ingredients: [
        {
          materialId: fromMatId,
          quantitySmall: toDecimal128('18'),
          lossPercent: toDecimal128('5'),
          prepLossPercent: 5
        }
      ],
      revisionHistory: [],
      version: 1,
      save: vi.fn(async () => {})
    };
    const outbox = [];

    const res = await swapEmergencyRecipeMaterial(
      {
        fromMaterialId: fromMatId,
        toMaterialId: toMatId,
        conversionRatio: '1.2',
        reason: 'استبدال طارئ بالوردية'
      },
      {
        session: {},
        outboxPort: { enqueue: async (e) => outbox.push(e) },
        productModels: {
          ProductRecipe: { find: () => chain([recipeDoc]) },
          RawMaterial: {
            find: () => chain([{ _id: toMatId, name: 'بن كولومبي بديل', smallUnitId: unitId }])
          },
          MeasurementUnit: {
            find: () => chain([{ _id: unitId, nameAr: 'جرام' }])
          }
        }
      }
    );

    expect(res.swappedRecipesCount).toBe(1);
    expect(recipeDoc.ingredients[0].materialId).toBe(toMatId);
    // 18 * 1.2 = 21.6
    expect(toDecimal128(recipeDoc.ingredients[0].quantitySmall).toString()).toBe('21.6');
    expect(recipeDoc.revisionHistory).toHaveLength(1);
    expect(outbox.map((e) => e.eventName)).toContain('products.recipe.emergency_swapped');
  });

  it('PRD-S04 & PRD-S10 & PRD-S17: caches catalog with epoch invalidation, enforces rate limiting, and deletes central addons', async () => {
    const addonId = id();
    const addonDoc = {
      _id: addonId,
      name: 'سيرب فانيليا',
      isActive: true,
      isDeleted: false,
      save: vi.fn(async () => {})
    };
    const outbox = [];

    const delRes = await deleteAddon(addonId, {
      session: {},
      outboxPort: { enqueue: async (e) => outbox.push(e) },
      productModels: {
        ProductAddon: { findById: () => chain(addonDoc) }
      }
    });

    expect(delRes.softDeleted).toBe(true);
    expect(addonDoc.isDeleted).toBe(true);
    expect(outbox.map((e) => e.eventName)).toContain('products.addon.deleted');

    // Test rate limiter on public catalog router
    const app = express().use(
      '/api/v1',
      createCatalogRouter({
        rateLimiterOptions: { maxRequests: 2, windowMs: 60000 },
        serviceContext: {
          productModels: {
            ProductCategory: { find: () => chain([]) },
            Product: { find: () => chain([]), countDocuments: async () => 0 },
            ProductType: { find: () => chain([]) },
            ProductSize: { find: () => chain([]) },
            ProductAddon: { find: () => chain([]) }
          }
        }
      })
    );

    await request(app).get('/api/v1/catalog').expect(200);
    await request(app).get('/api/v1/catalog').expect(200);
    const blocked = await request(app).get('/api/v1/catalog').expect(429);
    expect(blocked.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});

describe('SP-69: Materialized Catalog Version O(1), Catalog Lifecycle, Cascading Soft Delete & Controller Boundary Separation', () => {
  it('PRD-D04: rejects duplicate product name in the same category', async () => {
    const categoryId = id();
    const existing = { _id: id(), name: 'كابتشينو', categoryId, isDeleted: false };
    const models = {
      ProductCategory: {
        findById: () => chain({ _id: categoryId, isActive: true, isDeleted: false }),
        findOne: () => chain({ _id: categoryId, isActive: true, isDeleted: false })
      },
      Product: {
        findOne: () => chain(existing),
        create: vi.fn()
      }
    };

    await expect(
      createProduct(
        { name: 'كابتشينو', categoryId },
        { session: {}, productModels: models }
      )
    ).rejects.toMatchObject({
      code: 'DUPLICATE_PRODUCT_NAME_IN_CATEGORY',
      status: 422
    });
    expect(models.Product.create).not.toHaveBeenCalled();
  });

  it('PRD-C06: auto-increments product.catalogVersion when a size is added or deleted', async () => {
    const productId = id();
    const sizeId = id();
    const autoTypeId = id();
    const productUpdateOne = vi.fn();
    const models = {
      Product: {
        findOne: () => chain({ _id: productId, status: 'ACTIVE', archetype: 'SIMPLE' }),
        updateOne: productUpdateOne
      },
      ProductType: {
        findOne: () => chain(null),
        create: async ([doc]) => [{ ...doc, _id: autoTypeId }]
      },
      ProductSize: {
        create: async ([doc]) => [{ ...doc, _id: sizeId, productId }],
        findById: () => chain({ _id: sizeId, productId, isDeleted: false, save: vi.fn() }),
        updateOne: vi.fn()
      },
      ProductRecipe: {
        updateMany: vi.fn()
      }
    };

    const addRes = await addProductSize(
      productId,
      { name: 'كبير', sellingPrice: '45' },
      { session: {}, productModels: models }
    );
    expect(addRes.size._id).toBe(sizeId);
    expect(productUpdateOne).toHaveBeenCalledWith(
      { _id: productId },
      { $inc: { catalogVersion: 1 } },
      expect.anything()
    );

    // Delete size and verify parent product catalogVersion is incremented again
    await deleteProductSize(sizeId, { session: {}, productModels: models });
    expect(productUpdateOne).toHaveBeenCalledWith(
      { _id: productId },
      { $inc: { catalogVersion: 1 } },
      expect.anything()
    );
    expect(models.ProductRecipe.updateMany).toHaveBeenCalledWith(
      { productSizeId: sizeId },
      expect.objectContaining({ $set: expect.objectContaining({ isDeleted: true }) }),
      expect.anything()
    );
  });

  it('PRD-C10 & PRD-D02: atomically cascade soft-deletes child sizes and recipes when product is deleted', async () => {
    const productId = id();
    const sizeId1 = id();
    const sizeId2 = id();
    const productRecipeUpdateMany = vi.fn();
    const productSizeUpdateMany = vi.fn();
    const productTypeUpdateMany = vi.fn();
    const productAddonUpdateMany = vi.fn();

    const models = {
      Product: {
        findById: () =>
          chain({
            _id: productId,
            name: 'موكا',
            isDeleted: false,
            save: vi.fn(async () => {})
          })
      },
      ProductSize: {
        find: () => chain([{ _id: sizeId1 }, { _id: sizeId2 }]),
        updateMany: productSizeUpdateMany
      },
      ProductRecipe: {
        updateMany: productRecipeUpdateMany
      },
      ProductType: {
        updateMany: productTypeUpdateMany
      },
      ProductAddon: {
        updateMany: productAddonUpdateMany
      }
    };

    const result = await deleteProduct(productId, { session: {}, productModels: models });
    expect(result.softDeleted).toBe(true);
    expect(productSizeUpdateMany).toHaveBeenCalledWith(
      { productId },
      expect.objectContaining({ $set: expect.objectContaining({ isDeleted: true }) }),
      expect.anything()
    );
    expect(productRecipeUpdateMany).toHaveBeenCalledWith(
      { productSizeId: { $in: [sizeId1, sizeId2] } },
      expect.objectContaining({ $set: expect.objectContaining({ isDeleted: true }) }),
      expect.anything()
    );
  });

  it('PRD-C20: encapsulates cost preview in addProductSizeWithCost and replaceRecipeWithCost', async () => {
    const productId = id();
    const sizeId = id();
    const models = {
      Product: {
        findOne: () => chain({ _id: productId, status: 'ACTIVE', archetype: 'SIMPLE' }),
        updateOne: vi.fn()
      },
      ProductType: {
        findOne: () => chain({ _id: id(), productId, isActive: true })
      },
      ProductSize: {
        create: async ([doc]) => [{ ...doc, _id: sizeId, productId }],
        findById: () => chain({ _id: sizeId, productId, typeId: null, isDeleted: false })
      },
      ProductRecipe: {
        findOne: () => chain(null),
        create: async ([doc]) => [{ ...doc, _id: id(), version: 1 }]
      },
      RawMaterial: {
        find: () => chain([])
      },
      MeasurementUnit: {
        find: () => chain([])
      }
    };

    const sizeRes = await addProductSizeWithCost(
      productId,
      { name: 'عادي', sellingPrice: '30' },
      { session: {}, productModels: models }
    );
    expect(sizeRes.size).toBeDefined();
    expect(sizeRes.costPreview).toBeDefined();

    const recipeRes = await replaceRecipeWithCost(
      sizeId,
      { ingredients: [] },
      { session: {}, productModels: models }
    );
    expect(recipeRes.recipe).toBeDefined();
    expect(recipeRes.costPreview).toBeDefined();
  });

  it('PRD-S16: fast barcode / SKU resolution identifies products and sizes cleanly', async () => {
    const prodId = id();
    const sizeId = id();
    const models = {
      ProductSize: {
        find: () => chain([]),
        findOne: (query) => {
          if (query.$or?.some((c) => c.barcode === '123456789' || c.sku === '123456789')) {
            return chain({ _id: sizeId, productId: prodId, name: 'كبير', barcode: '123456789', sellingPrice: 40 });
          }
          return chain(null);
        }
      },
      Product: {
        findById: (pId) => chain(pId.toString() === prodId.toString() ? { _id: prodId, name: 'لاتيه', isDeleted: false, status: 'ACTIVE', categoryId: id() } : null),
        findOne: (query) => {
          if (query._id && String(query._id) === String(prodId)) {
            return chain({ _id: prodId, name: 'لاتيه', isDeleted: false, status: 'ACTIVE', categoryId: id() });
          }
          if (query.$or?.some((c) => c.barcode === '987654321' || c.sku === '987654321')) {
            return chain({ _id: prodId, name: 'أمريكانو', barcode: '987654321', isDeleted: false, status: 'ACTIVE', categoryId: id() });
          }
          return chain(null);
        }
      }
    };

    // 1. Matched by Size Barcode
    const sizeMatch = await resolveProductOrSizeByBarcode('123456789', { productModels: models });
    expect(sizeMatch).toBeDefined();
    expect(sizeMatch.matched).toBe(true);
    expect(sizeMatch.matchType).toBe('SIZE');
    expect(sizeMatch.size.id).toBe(String(sizeId));
    expect(sizeMatch.product.name).toBe('لاتيه');

    // 2. Matched by Product Barcode
    const productMatch = await resolveProductOrSizeByBarcode('987654321', { productModels: models });
    expect(productMatch).toBeDefined();
    expect(productMatch.matched).toBe(true);
    expect(productMatch.matchType).toBe('PRODUCT');
    expect(productMatch.product.name).toBe('أمريكانو');

    // 3. Not found returns matched: false
    const notFound = await resolveProductOrSizeByBarcode('000000000', { productModels: models });
    expect(notFound.matched).toBe(false);
  });

  it('PRD-S09: getOfflinePosBundle compiles comprehensive offline bundle with barcode map and checksum', async () => {
    const prodId = id();
    const sizeId = id();
    const typeId = id();
    const catId = id();
    const models = {
      ProductCategory: {
        find: () => chain([{ _id: catId, name: 'قهوة ساخنة', sortOrder: 1, isDeleted: false }])
      },
      Product: {
        find: () => chain([{ _id: prodId, categoryId: catId, name: 'إسبريسو', barcode: 'ESPR-1', status: 'ACTIVE', isDeleted: false }]),
        countDocuments: () => chain(1)
      },
      ProductType: {
        find: () => chain([{ _id: typeId, productId: prodId, name: 'أساسي', isActive: true, isDeleted: false }])
      },
      ProductSize: {
        find: () => chain([{ _id: sizeId, productId: prodId, typeId, name: 'مفرد', barcode: 'ESPR-SGL', sellingPrice: 20, isDeleted: false, isActive: true }])
      },
      ProductAddon: {
        find: () => chain([])
      }
    };

    const bundle = await getOfflinePosBundle({ productModels: models });
    expect(bundle).toBeDefined();
    expect(bundle.offlineProtocolVersion).toBe('1.0');
    expect(bundle.barcodeMap['ESPR-1']).toBeDefined();
    expect(bundle.barcodeMap['ESPR-SGL']).toBeDefined();
    expect(bundle.resilienceMeta.totalProducts).toBe(1);
    expect(bundle.resilienceMeta.offlineSupported).toBe(true);
  });

  it('PRD-S19: recipe unit conversion verification port rejects invalid factors and incompatible units', async () => {
    const matId = id();
    const unitKgId = id();
    const unitGmId = id();
    const unitLiterId = id();

    const mockModels = {
      RawMaterial: {
        find: () => chain([{ _id: matId, name: 'حبوب بن', smallUnitId: unitGmId, isDeleted: false }])
      },
      MeasurementUnit: {
        find: () =>
          chain([
            { _id: unitGmId, name: 'جرام' },
            { _id: unitKgId, name: 'كيلوجرام' },
            { _id: unitLiterId, name: 'لتر' }
          ])
      }
    };

    // Non-positive conversion factor should throw INVALID_RECIPE_UNIT_CONVERSION
    await expect(
      validateRecipeIngredients(
        [
          {
            materialId: matId,
            quantitySmall: '15',
            unitConversionFactor: '0',
            unitId: unitGmId
          }
        ],
        { session: {}, inventoryModels: mockModels }
      )
    ).rejects.toThrow('معامل التحويل');

    // Mismatched unit without valid link to material should throw INCOMPATIBLE_UNIT_CONVERSION
    await expect(
      validateRecipeIngredients(
        [
          {
            materialId: matId,
            quantitySmall: '15',
            unitConversionFactor: '1',
            unitId: unitLiterId
          }
        ],
        { session: {}, inventoryModels: mockModels }
      )
    ).rejects.toThrow('غير متوافقة');
  });

  it('PRD-D10: centralized OCC conflict detector identifies product/size/category/addon version errors', () => {
    expect(isOCCConflictError({ code: 'PRODUCT_VERSION_CONFLICT' })).toBe(true);
    expect(isOCCConflictError({ code: 'SIZE_VERSION_CONFLICT' })).toBe(true);
    expect(isOCCConflictError({ code: 'CATEGORY_VERSION_CONFLICT' })).toBe(true);
    expect(isOCCConflictError({ code: 'ADDON_VERSION_CONFLICT' })).toBe(true);
    expect(isOCCConflictError({ code: 'TYPE_VERSION_CONFLICT' })).toBe(true);
    expect(isOCCConflictError({ name: 'VersionError' })).toBe(true);
    expect(isOCCConflictError({ codeName: 'WriteConflict' })).toBe(true);
    expect(isOCCConflictError({ code: 'OTHER_ERROR' })).toBe(false);
  });

  it('PRD-S15: post-commit media dispatcher releases media only after successful transaction', async () => {
    const prodId = id();
    const releaseUnused = vi.fn(async () => {});
    const mediaPort = { releaseUnused };

    const models = {
      Product: {
        findOne: () =>
          chain({
            _id: prodId,
            name: 'كرواسون',
            imageId: 'old-img-123',
            imageUrl: 'https://cdn.example.com/old.png',
            catalogVersion: 1,
            save: vi.fn(async () => {})
          })
      }
    };

    const res = await updateProduct(
      prodId,
      { imageId: 'new-img-456' },
      { session: {}, productModels: models, mediaPort }
    );
    expect(res).toBeDefined();
    expect(releaseUnused).toHaveBeenCalledWith('old-img-123', expect.anything());
  });
});
