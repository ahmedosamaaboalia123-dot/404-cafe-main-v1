import { z } from "zod";

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, "معرف غير صالح");
const decimal = z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/, "رقم عشري غير صالح");
const positive = decimal.refine((value) => Number(value) > 0, "يجب أن يكون أكبر من صفر");
const isoDate = z.string().date("التاريخ غير صحيح (YYYY-MM-DD)");

const purchaseLineSchema = z.object({
  materialId: objectId,
  supplierId: objectId.optional(),
  quantityLarge: positive,
  largeUnitPrice: positive,
}).strict();

// PUR-F03: Allow buying same material on multiple lines (different lots/prices)
const groupItems = z.array(purchaseLineSchema).min(1, "أضف بندًا واحدًا على الأقل").max(100);

export const createGroupSchema = z.object({
  items: groupItems,
  invoiceDate: isoDate.optional(),
  supplierInvoiceRef: z.string().trim().max(100).optional(),
  directSupplierId: objectId.optional(),
}).strict();

export const updateGroupSchema = z.object({
  items: groupItems,
  invoiceDate: isoDate.optional(),
  supplierInvoiceRef: z.string().trim().max(100).optional(),
  directSupplierId: objectId.optional(),
  expectedVersion: z.number().int().min(0),
}).strict();

export const deleteGroupSchema = z.object({
  expectedVersion: z.number().int().min(0),
}).strict();

export const splitGroupSchema = z.object({
  expectedVersion: z.number().int().min(0),
}).strict();

const paymentMethodEnum = z.enum(["CREDIT", "CASH", "BANK_TRANSFER", "INSTAPAY", "WALLET"]);

// PUR-F04 & PUR-F20: Expiry date is optional; Settlement options (postAsDebt, paidAmount, paymentMethod) supported
export const registerItemSchema = z.object({
  receivedOn: isoDate,
  expiryOn: z.string().date("تاريخ الصلاحية غير صحيح").optional().nullable(),
  hasExpiry: z.boolean().optional(),
  expectedVersion: z.number().int().min(0),
  postAsDebt: z.boolean().optional(),
  paidAmount: decimal.optional(),
  paymentMethod: paymentMethodEnum.optional(),
}).strict();

export const registerManySchema = z.object({
  expectedVersion: z.number().int().min(0),
  postAsDebt: z.boolean().optional(),
  paidAmount: decimal.optional(),
  paymentMethod: paymentMethodEnum.optional(),
  items: z.array(z.object({
    purchaseItemId: objectId,
    receivedOn: isoDate,
    expiryOn: z.string().date("تاريخ الصلاحية غير صحيح").optional().nullable(),
    hasExpiry: z.boolean().optional(),
    expectedItemVersion: z.number().int().min(0),
  }).strict()).min(1, "حدد بندًا واحدًا على الأقل").max(50)
    .refine((items) => new Set(items.map((item) => item.purchaseItemId)).size === items.length, {
      message: "البند مكرر",
      path: ["items"],
    }),
}).strict();

export function firstPurchaseFormError(result) {
  return result.success ? null : result.error.issues[0]?.message || "راجع البيانات";
}
