import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const money = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/)
  .refine((value) => Number(value) > 0, 'amount must be positive');

const notFutureDate = (val) => {
  const limit = new Date();
  limit.setDate(limit.getDate() + 1);
  return val <= limit.toISOString().slice(0, 10);
};

export const supplierIdParams = z.object({ id: objectId }).strict();

export const suppliersQuery = z
  .object({
    search: z.string().trim().max(100).optional(),
    city: z.string().trim().max(100).optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED', 'ALL']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10)
  })
  .strict();

export const createSupplierBody = z
  .object({
    name: z.string().trim().min(2).max(120),
    contactPerson: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(7).max(30),
    city: z.string().trim().min(2).max(100)
  })
  .strict();

export const updateSupplierBody = createSupplierBody
  .partial()
  .extend({ expectedVersion: z.number().int().min(0) })
  .strict();

export const deleteSupplierBody = z
  .object({
    expectedVersion: z.number().int().min(0),
    reason: z.string().trim().max(500).optional().default('حذف بناءً على طلب المستخدم')
  })
  .strict();

export const archiveSupplierBody = z
  .object({
    expectedVersion: z.number().int().min(0).optional(),
    reason: z.string().trim().max(500).optional().default('أرشفة المورد')
  })
  .strict();

export const createEntryBody = z
  .object({
    kind: z.enum(['DEBT', 'RECEIVABLE', 'DEBT_PAYMENT', 'RECEIVABLE_COLLECTION']),
    amount: money,
    occurredOn: z.iso.date().refine(notFutureDate, { message: 'تاريخ المعاملة لا يمكن أن يكون في المستقبل' }),
    paymentMethod: z
      .enum(['CASH', 'BANK_TRANSFER', 'VODAFONE_CASH', 'INSTAPAY', 'CHECK', 'OTHER'])
      .optional()
      .default('CASH'),
    referenceNo: z.string().trim().max(100).optional(),
    notes: z.string().trim().max(500).optional(),
    origin: z.enum(['MANUAL', 'PURCHASE_INVOICE', 'DRAWER', 'RETURN_INVOICE']).optional(),
    expectedAccountVersion: z.number().int().min(0).optional()
  })
  .strict();

export const entriesQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
    kind: z
      .enum(['DEBT', 'RECEIVABLE', 'DEBT_PAYMENT', 'RECEIVABLE_COLLECTION'])
      .optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional()
  })
  .strict()
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    path: ['from'],
    message: 'from must be before to'
  });

export const deleteEntryBody = z
  .object({
    reason: z.string().trim().max(500).optional().default('حذف قيد بناءً على طلب المستخدم'),
    expectedAccountVersion: z.number().int().min(0)
  })
  .strict();

export const updateEntryBody = z
  .object({
    amount: money,
    occurredOn: z.iso.date().refine(notFutureDate, { message: 'تاريخ المعاملة لا يمكن أن يكون في المستقبل' }),
    notes: z.string().trim().max(500).optional(),
    reason: z.string().trim().max(500).optional().default('تعديل قيد بناءً على طلب المستخدم'),
    expectedAccountVersion: z.number().int().min(0)
  })
  .strict();
