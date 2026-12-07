import { z } from "zod";

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, "معرف غير صالح");
const decimal = z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/, "رقم عشري غير صالح");
const positive = decimal.refine((value) => Number(value) > 0, "يجب أن يكون أكبر من صفر");

export const materialFormSchema = z.object({
  name: z.string().trim().min(2, "اسم المادة لا يقل عن حرفين").max(120),
  sku: z.string().trim().max(50).optional(),
  barcode: z.string().trim().max(50).optional(),
  category: z.enum(["BEVERAGE_INGREDIENT", "PACKAGING_DISPOSABLE", "OPERATIONAL_SUPPLY", "OTHER"]).optional().default("BEVERAGE_INGREDIENT"),
  supplierId: objectId.optional(),
  largeUnitId: objectId,
  smallUnitId: objectId,
  // Internal unit metadata used for client-side validation, stripped before the API request.
  largeUnitKind: z.string().min(1, "اختر وحدة كبيرة صالحة"),
  smallUnitKind: z.string().min(1, "اختر وحدة صغيرة صالحة"),
  smallUnitPhysicalFactor: decimal,
  conversionFactor: decimal.refine((value) => Number(value) >= 1, "معامل التحويل يجب ألا يقل عن واحد"),
  smallQuantityStep: positive,
  referenceLargeUnitPrice: positive.optional(),
  minStockSmall: decimal,
  maxStockSmall: decimal.optional(),
  prepLossPercent: decimal.optional(),
  storageCondition: z.enum(["DRY", "CHILLED_4C", "FROZEN_MINUS_18"]).optional().default("DRY"),
  allergens: z.array(z.string().trim()).optional().default([]),
  expiryAlertDays: z.coerce.number().int().min(0, "لا يقل عن صفر").max(3650),
}).strict()
  .superRefine((value, context) => {
    if (value.largeUnitId === value.smallUnitId) {
      context.addIssue({ code: "custom", message: "الوحدة الكبيرة يجب أن تختلف عن الصغيرة", path: ["smallUnitId"] });
    }
    if (Number(value.smallUnitPhysicalFactor) !== 1) {
      context.addIssue({ code: "custom", message: "الوحدة الصغيرة يجب أن تكون وحدة أساسية معاملها 1", path: ["smallUnitId"] });
    }
    if (value.largeUnitKind === "CONTAINER" && value.smallUnitKind !== "COUNT") {
      context.addIssue({ code: "custom", message: "وحدة الكرتونة يجب أن تقابل وحدة من نوع قطعة", path: ["smallUnitId"] });
    } else if (value.largeUnitKind !== "CONTAINER" && value.smallUnitKind !== value.largeUnitKind) {
      context.addIssue({ code: "custom", message: "نوع الوحدة الصغيرة يجب أن يطابق نوع الوحدة الكبيرة", path: ["smallUnitId"] });
    }
  })
  .transform(({ largeUnitKind, smallUnitKind, smallUnitPhysicalFactor, ...payload }) => payload);

export const deleteMaterialSchema = z.object({ reason: z.string().trim().min(3, "اكتب سببًا من 3 أحرف على الأقل").max(500), expectedVersion: z.number().int().min(0) }).strict();

export const withdrawFormSchema = z.object({
  batchId: objectId,
  quantityLarge: positive,
  reason: z.string().trim().min(3, "اكتب سببًا من 3 أحرف على الأقل").max(500),
  withdrawalReasonCode: z.enum(["DIAL_IN_CALIBRATION", "WASTE_AND_SPILLAGE", "EXPIRED_DISPOSAL", "STAFF_DRINK", "RECIPE_TESTING", "OTHER"]).optional().default("OTHER"),
  occurredOn: z.string().date("التاريخ غير صحيح"),
  expectedBatchVersion: z.number().int().min(0),
}).strict();

export function firstInventoryFormError(result) {
  return result.success ? null : result.error.issues[0]?.message || "راجع البيانات";
}
