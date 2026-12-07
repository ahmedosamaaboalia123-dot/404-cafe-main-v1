import { z } from "zod";

const requiredText = (label, max) => z.string().trim().min(2, `${label} لا يقل عن حرفين`).max(max, `${label} أطول من المسموح`);

const notFutureDate = (val) => {
  const limit = new Date();
  limit.setDate(limit.getDate() + 1);
  return val <= limit.toISOString().slice(0, 10);
};

export const supplierFormSchema = z.object({
  name: requiredText("اسم المورد", 120),
  contactPerson: requiredText("اسم المسؤول", 120),
  phone: z.string().trim().min(7, "رقم الهاتف لا يقل عن 7 أرقام").max(30, "رقم الهاتف أطول من المسموح"),
  city: requiredText("المدينة", 100),
}).strict();

export const deleteSupplierSchema = z.object({
  reason: z.string().trim().max(500).optional().default("حذف بناءً على طلب المستخدم"),
  expectedVersion: z.number().int().min(0)
}).strict();

export const supplierEntrySchema = z.object({
  kind: z.enum(["DEBT", "RECEIVABLE", "DEBT_PAYMENT", "RECEIVABLE_COLLECTION"]),
  amount: z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/, "المبلغ يجب أن يكون موجبًا وبحد أقصى منزلتان").refine((value) => Number(value) > 0, "المبلغ يجب أن يكون أكبر من صفر"),
  occurredOn: z.string().date("التاريخ غير صحيح").refine(notFutureDate, "تاريخ المعاملة لا يمكن أن يكون في المستقبل"),
  paymentMethod: z.enum(["CASH", "BANK_TRANSFER", "VODAFONE_CASH", "INSTAPAY", "CHECK", "OTHER"]).optional().default("CASH"),
  referenceNo: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500, "الملاحظات أطول من المسموح").optional(),
  expectedAccountVersion: z.number().int().min(0),
}).strict();

export const updateEntrySchema = z.object({
  amount: supplierEntrySchema.shape.amount,
  occurredOn: supplierEntrySchema.shape.occurredOn,
  notes: supplierEntrySchema.shape.notes,
  reason: z.string().trim().max(500).optional().default("تعديل قيد بناءً على طلب المستخدم"),
  expectedAccountVersion: z.number().int().min(0)
}).strict();

export function firstSupplierFormError(result) {
  return result.success ? null : result.error.issues[0]?.message || "راجع البيانات";
}
