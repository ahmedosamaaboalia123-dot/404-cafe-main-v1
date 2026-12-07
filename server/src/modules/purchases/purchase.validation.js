import { z } from 'zod';
const id = z.string().regex(/^[a-f\d]{24}$/i, 'معرف غير صالح');
const decimal = z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/, 'صيغة رقمية غير صحيحة');
const positive = decimal.refine((v) => Number(v) > 0, 'يجب أن تكون القيمة أكبر من صفر');
const items = z
  .array(
    z
      .object({
        materialId: id,
        supplierId: id.optional(),
        quantityLarge: positive,
        largeUnitPrice: positive
      })
      .strict()
  )
  .min(1, 'يجب إضافة صنف واحد على الأقل')
  .max(100);

export const idParams = z.object({ id }).strict();
export const createGroupBody = z
  .object({
    items,
    invoiceDate: z.iso.date().optional(),
    supplierInvoiceRef: z.string().trim().max(100).optional(),
    directSupplierId: id.optional()
  })
  .strict();
export const updateGroupBody = z
  .object({
    items,
    invoiceDate: z.iso.date().optional(),
    supplierInvoiceRef: z.string().trim().max(100).optional(),
    directSupplierId: id.optional(),
    expectedVersion: z.number().int().min(0)
  })
  .strict();
export const deleteGroupBody = z.object({ expectedVersion: z.number().int().min(0) }).strict();
export const splitBody = z.object({ expectedVersion: z.number().int().min(0) }).strict();
const paymentMethodEnum = z.enum(['CREDIT', 'CASH', 'BANK_TRANSFER', 'INSTAPAY', 'WALLET']);
export const registerItemBody = z
  .object({
    receivedOn: z.iso.date(),
    expiryOn: z.iso.date().optional().nullable(),
    hasExpiry: z.boolean().optional(),
    expectedVersion: z.number().int().min(0),
    postAsDebt: z.boolean().optional(),
    paidAmount: decimal.optional(),
    paymentMethod: paymentMethodEnum.optional()
  })
  .strict()
  .refine((v) => v.hasExpiry === false || (v.expiryOn !== undefined && v.expiryOn !== null), {
    path: ['expiryOn'],
    message: 'تاريخ الصلاحية مطلوب للأصناف ذات الصلاحية'
  });

export const registerManyBody = z
  .object({
    expectedVersion: z.number().int().min(0),
    postAsDebt: z.boolean().optional(),
    paidAmount: decimal.optional(),
    paymentMethod: paymentMethodEnum.optional(),
    items: z
      .array(
        z
          .object({
            purchaseItemId: id,
            receivedOn: z.iso.date(),
            expiryOn: z.iso.date().optional().nullable(),
            hasExpiry: z.boolean().optional(),
            expectedItemVersion: z.number().int().min(0)
          })
          .strict()
          .refine((item) => item.hasExpiry === false || (item.expiryOn !== undefined && item.expiryOn !== null), {
            path: ['expiryOn'],
            message: 'تاريخ الصلاحية مطلوب لكل دفعة ذات صلاحية'
          })
      )
      .min(1)
      .max(100)
  })
  .strict()
  .refine((v) => new Set(v.items.map((i) => i.purchaseItemId)).size === v.items.length, {
    path: ['items'],
    message: 'duplicate purchase item'
  });
export const screenQuery = z
  .object({
    tab: z.enum(['unregistered', 'registered', 'all']).default('unregistered'),
    search: z.string().trim().max(100).optional(),
    supplierId: id.optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10)
  })
  .strict();
