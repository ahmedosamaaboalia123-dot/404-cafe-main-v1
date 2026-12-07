import { z } from 'zod';

const id = z.string().regex(/^[a-f\d]{24}$/i);
const version = z.number().int().min(0);

export const idParams = z.object({ id }).strict();

const orderInputItem = z
  .object({
    productId: id,
    productSizeId: id,
    quantity: z.number().int().min(1).max(100),
    addonIds: z.array(id).max(20).optional(),
    notes: z.string().trim().max(500).optional()
  })
  .strict();

const paymentSplitItem = z
  .object({
    method: z.enum(['CASH', 'CARD']),
    amount: z
      .union([
        z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/),
        z.number().positive()
      ])
      .transform((v) => String(v))
  })
  .passthrough();

export const adminOrderBody = z
  .object({
    items: z.array(orderInputItem).min(1).max(50),
    guestCount: z.number().int().min(1).max(50).optional(),
    capacity: z.number().int().min(1).max(50).optional(),
    customerId: id.optional(),
    customerName: z.string().trim().max(100).optional(),
    customerPhone: z.string().trim().max(20).optional(),
    expectedTableVersion: version
  })
  .passthrough();

export const sessionItemsBody = z
  .object({
    items: z.array(orderInputItem).min(1).max(50),
    roundNumber: z.number().int().min(1).max(100).optional(),
    expectedSessionVersion: version,
    expectedOrderVersion: version
  })
  .strict();

export const cancelSessionBody = z
  .object({
    reason: z.string().trim().min(3).max(500),
    expectedVersion: version
  })
  .strict();

export const closeSessionBody = z
  .object({
    payment: z
      .object({
        method: z.enum(['CASH', 'CARD', 'SPLIT']),
        amount: z
          .union([
            z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/),
            z.number().positive()
          ])
          .transform((v) => String(v))
          .optional(),
        splits: z.array(paymentSplitItem).min(1).max(10).optional(),
        paidAmount: z.union([z.string(), z.number()]).optional(),
        changeAmount: z.union([z.string(), z.number()]).optional(),
        customerId: id.optional(),
        customerName: z.string().trim().max(100).optional(),
        customerPhone: z.string().trim().max(20).optional()
      })
      .passthrough()
      .optional(),
    expectedVersion: version,
    customerId: id.optional(),
    customerName: z.string().trim().max(100).optional(),
    customerPhone: z.string().trim().max(20).optional(),
    guestCount: z.number().int().min(1).max(50).optional(),
    capacity: z.number().int().min(1).max(50).optional()
  })
  .passthrough();

export const tableStatusBody = z
  .object({
    outOfService: z.boolean(),
    reason: z.string().trim().min(3).max(500).optional(),
    expectedVersion: version
  })
  .strict()
  .refine((v) => v.outOfService !== true || v.reason, {
    message: 'إخراج الطاولة من الخدمة يتطلب سببًا',
    path: ['reason']
  });

export const transferSessionBody = z
  .object({
    targetTableId: id,
    expectedSessionVersion: version,
    reason: z.string().trim().max(500).optional()
  })
  .strict();

export const reserveTableBody = z
  .object({
    customerName: z.string().trim().min(2).max(100),
    customerPhone: z.string().trim().min(7).max(20),
    guestCount: z.number().int().min(1).max(50).default(2),
    reservedAt: z.string().or(z.date()),
    reservedUntil: z.string().or(z.date()).optional(),
    notes: z.string().trim().max(500).optional(),
    expectedVersion: version
  })
  .strict();

export const releaseReservationBody = z
  .object({
    expectedVersion: version
  })
  .strict();

export const voidItemBody = z
  .object({
    orderItemId: id,
    reason: z.string().trim().min(3).max(500),
    expectedSessionVersion: version,
    expectedOrderVersion: version
  })
  .strict();
