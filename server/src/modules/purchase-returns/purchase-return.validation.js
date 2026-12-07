import { z } from 'zod';
const id = z.string().regex(/^[a-f\d]{24}$/i);
const nonNegative = z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/);
const positive = nonNegative.refine((v) => Number(v) > 0);
const reasonCodeEnum = z.enum([
  'DAMAGED',
  'EXPIRED',
  'WRONG_ITEM',
  'OVER_DELIVERY',
  'QUALITY_DEFECT',
  'OTHER'
]);
const settlementTypeEnum = z.enum(['DEBT_DEDUCTION', 'CASH_REFUND', 'NONE']);
const refundMethodEnum = z.enum(['CREDIT_NOTE', 'CASH', 'BANK_TRANSFER', 'INSTAPAY', 'WALLET']);
const statusEnum = z.enum(['DRAFT', 'PENDING_INSPECTION', 'RETURNED', 'VOIDED', 'REJECTED']);

export const idParams = z.object({ id }).strict();
export const voidReturnBody = z
  .object({
    reason: z.string().trim().min(3).max(500).optional(),
    expectedVersion: z.number().int().min(0).optional()
  })
  .strict();
export const createReturnBody = z
  .object({
    returnDate: z.iso.date(),
    supplierId: id.optional(),
    status: statusEnum.optional(),
    settlementType: settlementTypeEnum.optional(),
    refundMethod: refundMethodEnum.optional(),
    restockingFee: nonNegative.optional(),
    vendorCreditNoteRef: z.string().trim().max(120).optional(),
    rmaNumber: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(1000).optional(),
    items: z
      .array(
        z
          .object({
            batchId: id,
            quantityLarge: positive,
            reasonCode: reasonCodeEnum.optional(),
            reason: z.string().trim().min(3).max(500),
            expectedBatchVersion: z.number().int().min(0)
          })
          .strict()
      )
      .min(1)
      .max(50)
  })
  .strict()
  .refine((v) => new Set(v.items.map((i) => i.batchId)).size === v.items.length, {
    path: ['items'],
    message: 'duplicate batch'
  });
export const returnsQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(10),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    supplierId: id.optional(),
    supplierSearch: z.string().trim().max(120).optional(),
    search: z.string().trim().max(120).optional(),
    reasonCode: reasonCodeEnum.optional(),
    status: statusEnum.optional()
  })
  .strict();
