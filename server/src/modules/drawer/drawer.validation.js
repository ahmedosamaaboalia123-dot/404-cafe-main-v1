import { z } from 'zod';
import { isPositive } from '../../platform/database/decimal.js';

const id = z.string().regex(/^[a-f\d]{24}$/i),
  money = z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/);

const isPositiveMoney = (v) => {
  try {
    return isPositive(v);
  } catch {
    return false;
  }
};

// Accept explicit amounts, including zero and Arabic numerals, without inventing a cash count.
export const actualClosingBalanceSchema = z.union([z.string(), z.number()])
  .transform(value => String(value).trim().replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))))
  .pipe(money);

export const idParams = z.object({ id }).strict();
export const txParams = z.object({ id, txId: id }).strict();

export const openBody = z
  .object({
    openingBalance: money,
    notes: z.string().trim().max(500).optional(),
    drawerKey: z.string().trim().max(100).optional(),
    locationId: z.string().trim().max(100).optional(),
    scopeType: z.enum(['POS', 'EMPLOYEE', 'BRANCH']).optional(),
    scopeId: id.optional()
  })
  .strict();

export const STANDARD_ACCOUNTING_CLASSES = [
  'EXPENSE',
  'SUPPLIES',
  'MAINTENANCE',
  'UTILITIES',
  'HOSPITALITY',
  'SUPPLIER_DEBT_PAYMENT',
  'SUPPLIER_RECEIVABLE_COLLECTION',
  'FLOAT_REFILL', // DRW-01: تغذية عهدة إضافية للدرج من الخزينة المركزية
  'SAFE_DROP', // DRW-01: توريد نقدية فائضة من الدرج للخزينة المركزية
  'OTHER_INCOME',
  'SALES_REVENUE',
  'ORDER_PAYMENT',
  'ORDER_REFUND',
  'DELIVERY_CASH',
  'MANUAL'
];

export const movementBody = z
  .object({
    amount: money.refine(isPositiveMoney, { message: 'المبلغ يجب أن يكون أكبر من صفر' }),
    accountingClass: z.enum(STANDARD_ACCOUNTING_CLASSES).default('MANUAL'),
    description: z.string().trim().min(2).max(500),
    reason: z
      .string()
      .trim()
      .max(500)
      .optional()
      .nullable()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
    paymentMethod: z.enum(['CASH', 'CARD', 'INSTAPAY', 'WALLET']).default('CASH'),
    operationRequestId: z.string().optional(),
    expectedVersion: z.number().int().min(0)
  })
  .strict();

export const closeBody = z
  .object({
    actualClosingBalance: actualClosingBalanceSchema,
    closingNotes: z.string().trim().max(500).nullish().transform((v) => v || undefined),
    differenceReason: z.string().trim().max(500).nullish().transform((v) => v || undefined),
    expectedVersion: z.coerce.number().int().min(0).nullish().transform((v) => v ?? undefined),
    confirmClose: z.coerce.boolean().default(true),
    forceClose: z.coerce.boolean().default(false)
  })
  .passthrough();

export const listQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10), // DRW-09 max 100
    status: z.enum(['OPEN', 'CLOSING', 'CLOSED']).optional(),
    from: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}/)).optional(),
    to: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}/)).optional()
  })
  .strict();

export const listTransactionsQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10), // DRW-09 max 100
    direction: z.enum(['IN', 'OUT']).optional(),
    paymentMethod: z.enum(['CASH', 'CARD', 'INSTAPAY', 'WALLET']).optional(),
    accountingClass: z.string().trim().max(80).optional(),
    sourceType: z.string().trim().max(80).optional(),
    search: z.string().trim().max(100).optional(),
    from: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}/)).optional(),
    to: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}/)).optional()
  })
  .strict();
