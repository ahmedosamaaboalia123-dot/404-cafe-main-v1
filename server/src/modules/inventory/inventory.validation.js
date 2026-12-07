import { z } from 'zod';
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'معرف غير صالح');
const decimal = z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/, 'صيغة رقمية غير صحيحة');
const conversion = decimal.refine((value) => Number(value) >= 1, 'معامل التحويل يجب ألا يقل عن واحد');
const positive = decimal.refine((value) => Number(value) > 0, 'يجب أن تكون القيمة أكبر من صفر');
export const idParams = z.object({ id: objectId }).strict();
export const materialDetailsQuery = z
  .object({
    include: z.string().optional(),
    batchesPage: z.coerce.number().int().min(1).default(1),
    batchesLimit: z.coerce.number().int().min(1).max(100).default(10),
    movementsPage: z.coerce.number().int().min(1).default(1),
    movementsLimit: z.coerce.number().int().min(1).max(100).default(10)
  })
  .strict();
export const batchParams = z.object({ id: objectId, batchId: objectId }).strict();
export const unitsQuery = z
  .object({
    kind: z.enum(['MASS', 'VOLUME', 'COUNT', 'CONTAINER']).optional(),
    active: z.enum(['true', 'false']).optional()
  })
  .strict();
export const materialsQuery = z
  .object({
    search: z.string().trim().max(100).optional(),
    supplierId: objectId.optional(),
    category: z.enum(['BEVERAGE_INGREDIENT', 'PACKAGING_DISPOSABLE', 'OPERATIONAL_SUPPLY', 'OTHER']).optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED', 'ALL']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10)
  })
  .strict();
export const createMaterialBody = z
  .object({
    name: z.string().trim().min(2).max(120),
    sku: z.string().trim().max(50).optional(),
    barcode: z.string().trim().max(50).optional(),
    category: z.enum(['BEVERAGE_INGREDIENT', 'PACKAGING_DISPOSABLE', 'OPERATIONAL_SUPPLY', 'OTHER']).optional().default('BEVERAGE_INGREDIENT'),
    supplierId: objectId.optional(),
    suppliers: z.array(objectId).optional(),
    largeUnitId: objectId,
    smallUnitId: objectId,
    conversionFactor: conversion,
    smallQuantityStep: positive,
    referenceLargeUnitPrice: positive.optional(),
    currency: z.literal('EGP').default('EGP'),
    minStockSmall: decimal,
    maxStockSmall: decimal.optional(),
    prepLossPercent: decimal.optional().default('0'),
    storageCondition: z.enum(['DRY', 'CHILLED_4C', 'FROZEN_MINUS_18']).optional().default('DRY'),
    allergens: z.array(z.string().trim().max(50)).optional().default([]),
    isComposite: z.boolean().optional().default(false),
    compositeRecipe: z
      .array(
        z.object({
          materialId: objectId,
          quantitySmall: decimal
        })
      )
      .optional()
      .default([]),
    expiryAlertDays: z.number().int().min(0).max(3650)
  })
  .strict().refine((value) => value.largeUnitId !== value.smallUnitId, { path: ['smallUnitId'], message: 'الوحدة الكبيرة يجب أن تختلف عن الصغيرة' });
export const updateMaterialBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    sku: z.string().trim().max(50).optional(),
    barcode: z.string().trim().max(50).optional(),
    category: z.enum(['BEVERAGE_INGREDIENT', 'PACKAGING_DISPOSABLE', 'OPERATIONAL_SUPPLY', 'OTHER']).optional(),
    supplierId: objectId.optional(),
    suppliers: z.array(objectId).optional(),
    largeUnitId: objectId.optional(),
    smallUnitId: objectId.optional(),
    conversionFactor: conversion.optional(),
    smallQuantityStep: positive.optional(),
    referenceLargeUnitPrice: positive.optional(),
    minStockSmall: decimal.optional(),
    maxStockSmall: decimal.optional(),
    prepLossPercent: decimal.optional(),
    storageCondition: z.enum(['DRY', 'CHILLED_4C', 'FROZEN_MINUS_18']).optional(),
    allergens: z.array(z.string().trim().max(50)).optional(),
    isComposite: z.boolean().optional(),
    compositeRecipe: z
      .array(
        z.object({
          materialId: objectId,
          quantitySmall: decimal
        })
      )
      .optional(),
    expiryAlertDays: z.number().int().min(0).max(3650).optional(),
    expectedVersion: z.number().int().min(0)
  })
  .strict();
export const deleteMaterialBody = z.object({ expectedVersion: z.number().int().min(0), reason: z.string().trim().min(3).max(500) }).strict();

const notFutureDate = (val) => {
  const limit = new Date();
  limit.setDate(limit.getDate() + 1);
  return val <= limit.toISOString().slice(0, 10);
};

export const withdrawalBody = z
  .object({
    batchId: objectId,
    quantityLarge: positive,
    reason: z.string().trim().min(3).max(500),
    withdrawalReasonCode: z.enum(['DIAL_IN_CALIBRATION', 'WASTE_AND_SPILLAGE', 'EXPIRED_DISPOSAL', 'STAFF_DRINK', 'RECIPE_TESTING', 'OTHER']).optional().default('OTHER'),
    occurredOn: z.iso.date().refine(notFutureDate, { message: 'لا يمكن تسجيل حركة بتاريخ مستقبلي' }),
    expectedBatchVersion: z.number().int().min(0)
  })
  .strict();
export const updateBatchBody = z
  .object({
    expectedBatchVersion: z.number().int().min(0),
    expiryOn: z.iso.date().optional()
  })
  .strict();
export const prioritiesBody = z
  .object({
    expectedPriorityVersion: z.number().int().min(0, 'رقم إصدار الأولوية غير صالح'),
    orderedBatchIds: z.array(objectId).min(1, 'يجب تحديد دفعة واحدة على الأقل').max(500)
  })
  .strict()
  .refine((value) => new Set(value.orderedBatchIds).size === value.orderedBatchIds.length, {
    path: ['orderedBatchIds'],
    message: 'أرقام الدفعات مكررة في الترتيب'
  });
export const withdrawalsQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(10).default(10),
    materialId: objectId.optional(),
    supplierId: objectId.optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional()
  })
  .strict();
