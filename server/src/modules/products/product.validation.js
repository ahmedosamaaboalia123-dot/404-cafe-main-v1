import { z } from 'zod';
import {
  ADDON_SCOPES,
  ADDON_SCOPE_VALUES,
  MAX_ALLOWED_MATERIALS_PER_TYPE,
  MAX_INGREDIENTS_PER_RECIPE,
  normalizeEasternNumerals,
  PRODUCT_ARCHETYPES,
  PRODUCT_ARCHETYPE_VALUES,
  PRODUCT_STATUSES,
  PRODUCT_STATUS_VALUES
} from './product.constants.js';

const id = z.string().regex(/^[a-f\d]{24}$/i, { message: 'معرّف السجل غير صالح' });
const money = z.preprocess(
  normalizeEasternNumerals,
  z
    .string({ message: 'القيمة المالية مطلوبة' })
    .regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/, {
      message: 'يجب إدخال مبلغ صحيح أو برقمين عشريين كحد أقصى'
    })
    .refine((v) => Number(v) >= 0, { message: 'يجب أن يكون المبلغ صفراً أو أكبر' })
);
const quantity = z.preprocess(
  normalizeEasternNumerals,
  z
    .string({ message: 'الكمية مطلوبة' })
    .regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/, {
      message: 'يجب إدخال كمية رقمية صحيحة'
    })
    .refine((v) => Number(v) > 0, { message: 'يجب أن تكون الكمية أكبر من صفر' })
);
const percentDecimal = z.preprocess(
  (v) => (typeof v === 'number' ? String(v) : normalizeEasternNumerals(v)),
  z
    .string()
    .regex(/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/, {
      message: 'نسبة الفاقد يجب أن تكون رقماً صحيحاً أو عشرياً'
    })
    .refine((v) => Number(v) >= 0 && Number(v) <= 100, {
      message: 'نسبة الفاقد يجب أن تكون بين 0 و 100'
    })
);
const ingredientItem = z
  .object({
    materialId: id,
    quantitySmall: quantity,
    lossPercent: percentDecimal.optional(),
    prepLossPercent: z.coerce
      .number()
      .min(0, { message: 'نسبة الفاقد لا تقل عن 0%' })
      .max(100, { message: 'نسبة الفاقد لا تتجاوز 100%' })
      .optional()
  })
  .strict();

export const idParams = z.object({ id }).strict();
export const createCategoryBody = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, { message: 'اسم القسم يجب أن يتكون من حرفين على الأقل' })
      .max(100, { message: 'اسم القسم لا يتجاوز 100 حرف' }),
    description: z.string().trim().max(500, { message: 'الوصف لا يتجاوز 500 حرف' }).optional(),
    sortOrder: z.number().int().min(0).default(0)
  })
  .strict();
export const updateCategoryBody = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, { message: 'اسم القسم يجب أن يتكون من حرفين على الأقل' })
      .max(100, { message: 'اسم القسم لا يتجاوز 100 حرف' })
      .optional(),
    description: z.string().trim().max(500, { message: 'الوصف لا يتجاوز 500 حرف' }).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).optional(),
    expectedVersion: z.number().int().min(0)
  })
  .strict();
export const createProductBody = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, { message: 'اسم المنتج يجب أن يتكون من حرفين على الأقل' })
      .max(120, { message: 'اسم المنتج لا يتجاوز 120 حرفاً' }),
    description: z.string().trim().max(1000, { message: 'وصف المنتج لا يتجاوز 1000 حرف' }).optional(),
    archetype: z.enum(PRODUCT_ARCHETYPE_VALUES).default(PRODUCT_ARCHETYPES.VARIANT_MATRIX),
    sku: z.string().trim().max(64).nullable().optional(),
    barcode: z.string().trim().max(64).nullable().optional(),
    linkedMaterialId: id.nullable().optional(),
    retailQuantitySmall: quantity.optional(),
    imageId: id.optional(),
    categoryId: id,
    isVisibleInMenu: z.boolean().default(true),
    isTemporarilyUnavailable: z.boolean().optional(),
    unavailableReason: z.string().trim().max(200).nullable().optional(),
    status: z.enum(PRODUCT_STATUS_VALUES).default(PRODUCT_STATUSES.ACTIVE)
  })
  .strict();
export const updateProductBody = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, { message: 'اسم المنتج يجب أن يتكون من حرفين على الأقل' })
      .max(120, { message: 'اسم المنتج لا يتجاوز 120 حرفاً' })
      .optional(),
    description: z.string().trim().max(1000).optional(),
    archetype: z.enum(PRODUCT_ARCHETYPE_VALUES).optional(),
    sku: z.string().trim().max(64).nullable().optional(),
    barcode: z.string().trim().max(64).nullable().optional(),
    linkedMaterialId: id.nullable().optional(),
    retailQuantitySmall: quantity.optional(),
    imageId: id.nullable().optional(),
    categoryId: id.optional(),
    isVisibleInMenu: z.boolean().optional(),
    isTemporarilyUnavailable: z.boolean().optional(),
    unavailableReason: z.string().trim().max(200).nullable().optional(),
    status: z.enum(PRODUCT_STATUS_VALUES).optional(),
    expectedVersion: z.number().int().min(0)
  })
  .strict();
export const toggleAvailabilityBody = z
  .object({
    isTemporarilyUnavailable: z.boolean().optional(),
    reason: z.string().trim().max(200).nullable().optional()
  })
  .strict();
export const bulkProductsBody = z
  .object({
    productIds: z.array(id).min(1, { message: 'يرجى تحديد منتج واحد على الأقل' }).max(100),
    status: z.enum(PRODUCT_STATUS_VALUES).optional(),
    isVisibleInMenu: z.boolean().optional(),
    isTemporarilyUnavailable: z.boolean().optional(),
    unavailableReason: z.string().trim().max(200).nullable().optional(),
    categoryId: id.optional(),
    isDeleted: z.boolean().optional()
  })
  .strict();
export const createTypeBody = z
  .object({
    name: z.string().trim().min(1).max(100),
    allowedMaterialIds: z.array(id).max(MAX_ALLOWED_MATERIALS_PER_TYPE).default([]),
    sortOrder: z.number().int().min(0).default(0)
  })
  .strict();
export const createSizeBody = z
  .object({
    typeId: id.optional(),
    name: z.string().trim().min(1).max(100),
    sku: z.string().trim().max(64).nullable().optional(),
    barcode: z.string().trim().max(64).nullable().optional(),
    linkedMaterialId: id.nullable().optional(),
    retailQuantitySmall: quantity.optional(),
    sellingPrice: money,
    sortOrder: z.number().int().min(0).default(0),
    ingredients: z.array(ingredientItem).min(1).max(MAX_INGREDIENTS_PER_RECIPE).optional()
  })
  .strict();
export const typeParams = z.object({ id, typeId: id }).strict();
export const updateTypeBody = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    allowedMaterialIds: z.array(id).max(MAX_ALLOWED_MATERIALS_PER_TYPE).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).optional(),
    expectedVersion: z.number().int().min(0)
  })
  .strict();
export const updateSizeBody = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    typeId: id.optional(),
    sku: z.string().trim().max(64).nullable().optional(),
    barcode: z.string().trim().max(64).nullable().optional(),
    linkedMaterialId: id.nullable().optional(),
    retailQuantitySmall: quantity.optional(),
    sellingPrice: money.optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).optional(),
    expectedVersion: z.number().int().min(0)
  })
  .strict();
export const recipeBody = z
  .object({
    ingredients: z
      .array(ingredientItem)
      .min(1, { message: 'يجب إضافة مكون واحد على الأقل للوصفة' })
      .max(MAX_INGREDIENTS_PER_RECIPE, { message: 'تم تجاوز الحد الأقصى لمكونات الوصفة' }),
    reason: z.string().trim().max(300).optional(),
    expectedVersion: z.number().int().min(0).optional()
  })
  .strict();
export const emergencyMaterialSwapBody = z
  .object({
    fromMaterialId: id,
    toMaterialId: id,
    productId: id.optional(),
    sizeIds: z.array(id).max(100).optional(),
    conversionRatio: quantity.default('1'),
    reason: z.string().trim().max(300).default('استبدال طارئ أثناء الوردية')
  })
  .strict()
  .refine((v) => v.fromMaterialId !== v.toMaterialId, {
    message: 'الخامة البديلة يجب أن تختلف عن الخامة الأصلية'
  });
export const addonBody = z
  .object({
    scope: z.enum(ADDON_SCOPE_VALUES).default(ADDON_SCOPES.PRODUCT),
    categoryId: id.nullable().optional(),
    productId: id.nullable().optional(),
    name: z
      .string()
      .trim()
      .min(1, { message: 'اسم الإضافة مطلوب' })
      .max(100, { message: 'اسم الإضافة لا يتجاوز 100 حرف' }),
    sellingPrice: money,
    notes: z.string().trim().max(500).optional(),
    ingredients: z.array(ingredientItem).max(MAX_INGREDIENTS_PER_RECIPE).optional(),
    isActive: z.boolean().default(true),
    sortOrder: z.number().int().min(0).default(0)
  })
  .strict();
export const updateAddonBody = z
  .object({
    scope: z.enum(ADDON_SCOPE_VALUES).optional(),
    categoryId: id.nullable().optional(),
    name: z
      .string()
      .trim()
      .min(1, { message: 'اسم الإضافة مطلوب' })
      .max(100, { message: 'اسم الإضافة لا يتجاوز 100 حرف' })
      .optional(),
    sellingPrice: money.optional(),
    notes: z.string().trim().max(500).optional(),
    ingredients: z.array(ingredientItem).max(MAX_INGREDIENTS_PER_RECIPE).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).optional(),
    expectedVersion: z.number().int().min(0)
  })
  .strict();
// PRD-C11: Flexible pagination limit up to 100 for admin screens and catalog queries
export const centralAddonsQuery = z
  .object({
    scope: z.enum(ADDON_SCOPE_VALUES).optional(),
    categoryId: id.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20)
  })
  .strict();
export const productsQuery = z
  .object({
    categoryId: id.optional(),
    status: z.enum(PRODUCT_STATUS_VALUES).optional(),
    visible: z.enum(['true', 'false']).optional(),
    unavailable: z.enum(['true', 'false']).optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10)
  })
  .strict();
export const catalogQuery = z
  .object({
    categoryId: id.optional(),
    typeId: id.optional(),
    excludeUnavailable: z.enum(['true', 'false']).optional(),
    search: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10)
  })
  .strict();

/** Public best-seller window used by the menu and home screens. */
export const publicTopQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(10).default(6),
    days: z.coerce.number().int().min(1).max(365).default(30)
  })
  .strict();

/** PRD-S20: Bulk menu ingestion schema for categories, products, and initial sizes. */
export const importCatalogBody = z
  .object({
    categories: z
      .array(
        z
          .object({
            name: z.string().trim().min(2).max(100),
            description: z.string().trim().max(500).optional(),
            sortOrder: z.coerce.number().int().min(0).default(0)
          })
          .strict()
      )
      .max(100)
      .default([]),
    products: z
      .array(
        z
          .object({
            name: z.string().trim().min(2).max(120),
            categoryName: z.string().trim().min(2).max(100).optional(),
            categoryId: id.optional(),
            description: z.string().trim().max(1000).optional(),
            archetype: z
              .enum(PRODUCT_ARCHETYPE_VALUES)
              .default(PRODUCT_ARCHETYPES.VARIANT_MATRIX),
            sku: z.string().trim().max(64).nullable().optional(),
            barcode: z.string().trim().max(64).nullable().optional(),
            sellingPrice: money.optional(),
            sizeName: z.string().trim().min(1).max(100).default('موحد'),
            isVisibleInMenu: z.boolean().default(true),
            status: z.enum(PRODUCT_STATUS_VALUES).default(PRODUCT_STATUSES.ACTIVE)
          })
          .strict()
      )
      .max(200)
      .default([])
  })
  .strict();
