import { z } from "zod";

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, "معرف غير صالح");
const decimal = z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/, "رقم عشري غير صالح");
const positive = decimal.refine((value) => Number(value) > 0, "يجب أن يكون أكبر من صفر");

export const RETURN_REASON_OPTIONS = [
  { value: "DAMAGED", label: "تالف مصنعي / عبوة متضررة" },
  { value: "EXPIRED", label: "منتهي أو قريب انتهاء الصلاحية" },
  { value: "WRONG_ITEM", label: "صنف غير مطابق للمواصفات" },
  { value: "OVER_DELIVERY", label: "كمية زائدة عن الطلب" },
  { value: "QUALITY_DEFECT", label: "عيب جودة وتخزين" },
  { value: "OTHER", label: "سبب آخر" },
];

export const RETURN_SETTLEMENT_OPTIONS = [
  { value: "DEBT_DEDUCTION", label: "خصم من مديونية المورد (إشعار مدين)" },
  { value: "CASH_REFUND", label: "استرداد مالي فوري (خزينة / بنك / محفظة)" },
  { value: "NONE", label: "خصم مخزني فقط بدون أثر مالي" },
];

const reasonCodeEnum = z.enum(["DAMAGED", "EXPIRED", "WRONG_ITEM", "OVER_DELIVERY", "QUALITY_DEFECT", "OTHER"]);
const settlementTypeEnum = z.enum(["DEBT_DEDUCTION", "CASH_REFUND", "NONE"]);
const refundMethodEnum = z.enum(["CREDIT_NOTE", "CASH", "BANK_TRANSFER", "INSTAPAY", "WALLET"]);

export const createReturnSchema = z.object({
  returnDate: z.string().date("التاريخ غير صحيح (YYYY-MM-DD)"),
  supplierId: objectId.optional(),
  settlementType: settlementTypeEnum.optional(),
  refundMethod: refundMethodEnum.optional(),
  restockingFee: decimal.optional(),
  vendorCreditNoteRef: z.string().trim().max(120).optional(),
  rmaNumber: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(1000).optional(),
  items: z.array(z.object({
    batchId: objectId,
    quantityLarge: positive,
    reasonCode: reasonCodeEnum.optional(),
    reason: z.string().trim().min(3, "اكتب سببًا من 3 أحرف على الأقل").max(500),
    expectedBatchVersion: z.number().int().min(0),
  }).strict()).min(1, "أضف بندًا واحدًا على الأقل").max(50)
    .refine((items) => new Set(items.map((item) => item.batchId)).size === items.length, {
      message: "الدفعة مكررة في المرتجع",
      path: ["items"],
    }),
}).strict();

export function firstReturnFormError(result) {
  return result.success ? null : result.error.issues[0]?.message || "راجع البيانات";
}
