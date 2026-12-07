import { z } from 'zod';

const money = z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/, 'مبلغ غير صحيح');

const isPositiveMoneyString = (v) => {
  if (!v || v === '0' || v === '0.0' || v === '0.00') return false;
  const parts = v.split('.');
  const whole = parseInt(parts[0] || '0', 10);
  const fraction = parseInt((parts[1] || '').padEnd(2, '0').slice(0, 2) || '0', 10);
  return whole > 0 || fraction > 0;
};

export const openDrawerSchema = z
  .object({
    openingBalance: money,
    notes: z.string().trim().max(500).optional()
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
  'FLOAT_REFILL',
  'SAFE_DROP',
  'OTHER_INCOME',
  'SALES_REVENUE',
  'ORDER_PAYMENT',
  'ORDER_REFUND',
  'DELIVERY_CASH',
  'MANUAL'
];

export const movementSchema = z
  .object({
    amount: money.refine(isPositiveMoneyString, 'المبلغ يجب أن يكون أكبر من صفر'),
    accountingClass: z.enum(STANDARD_ACCOUNTING_CLASSES).default('MANUAL'),
    description: z.string().trim().min(2).max(500),
    reason: z.string().trim().max(500).optional().or(z.literal('')),
    paymentMethod: z.enum(['CASH', 'CARD', 'INSTAPAY', 'WALLET']).default('CASH'),
    expectedVersion: z.number().int().min(0)
  })
  .strict();

const moneyOrZero = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((val) => {
    if (val === null || val === undefined || val === '') return '0.00';
    let s = String(val).trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
    s = s.replace(/[^\d.]/g, '');
    if (s === '' || isNaN(Number(s))) return '0.00';
    const num = Number(s);
    if (num < 0) return '0.00';
    return Number(s).toFixed(2);
  });

export const closeDrawerSchema = z
  .object({
    actualClosingBalance: moneyOrZero.default('0.00'),
    closingNotes: z.string().trim().max(500).nullish().transform((v) => v || undefined),
    differenceReason: z.string().trim().max(500).nullish().transform((v) => v || undefined),
    expectedVersion: z.coerce.number().int().min(0).nullish().transform((v) => v ?? undefined),
    confirmClose: z.coerce.boolean().default(true),
    forceClose: z.coerce.boolean().default(false)
  })
  .passthrough();
