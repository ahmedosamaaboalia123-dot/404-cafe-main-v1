import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import { add, subtract, compare, toApiString } from '../../platform/database/decimal.js';
import { ApiError } from '../../platform/http/api-error.js';
import { CashDrawerShift, CashDrawerTransaction } from './drawer.models.js';
import { createCashTransaction, assertBranchIsolation } from './drawer.service.js';

const defaults = { CashDrawerShift, CashDrawerTransaction };

// DRW-S07: Zod Schemas for Public Port Governance
const moneyStr = z.preprocess(
  (v) => (v && typeof v === 'object' && typeof v.toString === 'function' ? toApiString(v) : v),
  z.union([
    z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/),
    z.number().positive().transform(String)
  ])
);

export const publicPaymentSchema = z
  .object({
    orderId: z.union([z.string(), z.any()]).transform((v) => String(v?._id || v)),
    orderNumber: z.string().optional(),
    amount: moneyStr.optional(),
    paymentMethod: z.enum(['CASH', 'CARD', 'INSTAPAY', 'WALLET']).default('CASH'),
    description: z.string().optional(),
    reason: z.string().optional(),
    sourceId: z.union([z.string(), z.any()]).transform((v) => (v ? String(v?._id || v) : undefined)).optional(),
    splits: z
      .array(
        z.object({
          amount: moneyStr,
          paymentMethod: z.enum(['CASH', 'CARD', 'INSTAPAY', 'WALLET']).default('CASH'),
          reason: z.string().optional(),
          sourceId: z.union([z.string(), z.any()]).transform((v) => (v ? String(v?._id || v) : undefined)).optional()
        })
      )
      .optional(),
    snapshots: z.record(z.any()).optional()
  })
  .refine(
    (data) => (Array.isArray(data.splits) && data.splits.length > 0) || (data.amount && Number(data.amount) > 0),
    {
      message: 'المبلغ مطلوب ويجب أن يكون أكبر من صفر'
    }
  );

export const publicRefundSchema = z
  .object({
    orderId: z.union([z.string(), z.any()]).transform((v) => String(v?._id || v)),
    orderNumber: z.string().optional(),
    amount: moneyStr.optional(),
    refundAmount: moneyStr.optional(),
    paymentMethod: z.enum(['CASH', 'CARD', 'INSTAPAY', 'WALLET']).default('CASH'),
    description: z.string().optional(),
    reason: z.string().optional(),
    sourceId: z.union([z.string(), z.any()]).transform((v) => (v ? String(v?._id || v) : undefined)).optional(),
    refundId: z.union([z.string(), z.any()]).optional(),
    snapshots: z.record(z.any()).optional()
  })
  .refine(
    (data) => {
      const amt = data.amount ?? data.refundAmount;
      return amt !== undefined && Number(amt) > 0;
    },
    { message: 'مبلغ الارتجاع مطلوب ويجب أن يكون أكبر من صفر' }
  )
  .transform((data) => ({
    ...data,
    amount: data.amount ?? data.refundAmount
  }));

export const publicSourceTxSchema = z.object({
  direction: z.enum(['IN', 'OUT']),
  amount: moneyStr.refine((v) => Number(v) > 0, { message: 'المبلغ يجب أن يكون أكبر من صفر' }),
  accountingClass: z.string().min(2),
  description: z.string().min(2),
  sourceType: z.string().min(2),
  sourceId: z.union([z.string(), z.any()]).transform((v) => String(v?._id || v)),
  paymentMethod: z.enum(['CASH', 'CARD', 'INSTAPAY', 'WALLET']).default('CASH'),
  reason: z.string().optional(),
  snapshots: z.record(z.any()).optional()
});

export function validatePublicPort(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    const firstIssue = result.error.issues?.[0];
    throw new ApiError({
      code: 'INVALID_PUBLIC_PORT_PAYLOAD',
      status: 400,
      messageAr: firstIssue?.message || 'بيانات غير صالحة لمنفذ الدرج العام',
      fieldErrors: result.error.flatten().fieldErrors
    });
  }
  return result.data;
}

// DRW-C15: Decouple shift retrieval from actorId and establish Central Cafe Drawer Resolution
// DRW-S16: Branch Multi-Tenancy Isolation Guard
export async function getCurrentActiveShift(context = {}) {
  assertBranchIsolation(context.locationId, context.drawerKey);
  const m = context.drawerModels ?? defaults;
  const drawerKey = context.drawerKey || 'CAFE_MAIN_DRAWER';
  const query = {
    status: 'OPEN',
    $or: [
      { drawerKey },
      { locationId: context.locationId || 'MAIN_BRANCH' },
      ...(context.actorId ? [{ scopeId: context.actorId }] : [])
    ]
  };

  const q = m.CashDrawerShift.findOne(query);
  let shift = context.session && typeof q?.session === 'function' ? await q.session(context.session) : await q;

  if (!shift) {
    // Fallback: check if ANY shift is OPEN in the single-branch cafe (DRW-01 & DRW-C15)
    const fallbackQ = m.CashDrawerShift.findOne({ status: 'OPEN' });
    shift = context.session && typeof fallbackQ?.session === 'function'
      ? await fallbackQ.session(context.session)
      : await fallbackQ;
  }

  if (!shift)
    throw new ApiError({
      code: 'OPEN_DRAWER_REQUIRED',
      status: 409,
      messageAr: 'يجب فتح الدرج أولًا'
    });
  return shift;
}

export const current = getCurrentActiveShift;

export async function createSupplierSettlement(input, context = {}) {
  const shift = await current(context);
  return createCashTransaction(
    {
      shiftId: shift._id,
      direction: input.direction,
      amount: input.amount,
      paymentMethod: input.paymentMethod ?? 'CASH',
      accountingClass:
        input.direction === 'IN' ? 'SUPPLIER_RECEIVABLE_COLLECTION' : 'SUPPLIER_DEBT_PAYMENT',
      description: 'تسوية يدوية لحساب مورد',
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      expectedVersion: shift.version,
      snapshots: { supplierId: String(input.supplierId) }
    },
    context
  );
}

export async function hasOpenShiftForEmployee(employeeId, context = {}) {
  if (!employeeId) return false;
  const m = context.drawerModels ?? defaults;
  if (!m.CashDrawerShift?.exists) return false;
  if (m === defaults && !mongoose.isValidObjectId(employeeId)) return false;
  return Boolean(
    await m.CashDrawerShift.exists({
      $or: [
        { scopeId: employeeId },
        { openedBy: employeeId }
      ],
      status: { $in: ['OPEN', 'CLOSING'] }
    }).session?.(context.session) ?? await m.CashDrawerShift.exists({
      $or: [
        { scopeId: employeeId },
        { openedBy: employeeId }
      ],
      status: { $in: ['OPEN', 'CLOSING'] }
    })
  );
}

// EMP-F20: Sovereign port alias for active shift guard
export const hasActiveDrawerSession = hasOpenShiftForEmployee;

export async function getOpenShiftWarnings(context = {}) {
  const m = context.drawerModels ?? defaults;
  const threshold = new Date((context.now ?? new Date()).getTime() - 12 * 60 * 60 * 1000);
  const shifts = await m.CashDrawerShift.find({ status: 'OPEN', openedAt: { $lte: threshold } })
    .sort({ openedAt: 1, _id: 1 })
    .limit(100)
    .lean();
  const now = context.now ?? new Date();
  return {
    count: shifts.length,
    sourceVersion: shifts.map((shift) => `${shift._id}:${shift.version ?? 0}`).join('|'),
    items: shifts.map((shift) => ({
      id: `OPEN_SHIFT_LONG:${shift._id}`,
      type: 'OPEN_SHIFT_LONG',
      severity: 'WARNING',
      shift: { id: String(shift._id), shiftNo: shift.shiftNo },
      currentValue: Math.floor((now - new Date(shift.openedAt)) / 3600000),
      thresholdValue: 12,
      messageAr: `الوردية ${shift.shiftNo} مفتوحة منذ أكثر من 12 ساعة`,
      link: `/drawer/shifts/${shift._id}`
    }))
  };
}

export async function createSourceCashTransaction(input, context = {}) {
  const valid = validatePublicPort(publicSourceTxSchema, input);
  const shift = await current(context);
  return createCashTransaction(
    {
      shiftId: shift._id,
      direction: valid.direction,
      amount: valid.amount,
      accountingClass: valid.accountingClass,
      description: valid.description,
      sourceType: valid.sourceType,
      sourceId: valid.sourceId,
      paymentMethod: valid.paymentMethod ?? 'CASH',
      reason: valid.reason ?? null,
      expectedVersion: shift.version,
      snapshots: valid.snapshots
    },
    context
  );
}

export async function getDailyDrawerMetricsForDashboard(range, context = {}) {
  const m = context.drawerModels ?? defaults;
  const match = {
    openedAt: { $gte: range.start, $lt: range.end }
  };
  const count = typeof m.CashDrawerShift.countDocuments === 'function'
    ? await m.CashDrawerShift.countDocuments(match).session(context.session)
    : 0;
  return { shiftsCount: count };
}

export async function getDrawerReportSummary(range, context = {}) {
  const m = context.drawerModels ?? defaults;
  const [transactions, openShifts, totalShifts] = await Promise.all([
    m.CashDrawerTransaction.find({
      recordedAt: { $gte: range.start, $lt: range.endExclusive }
    })
      .select({
        direction: 1,
        amount: 1,
        accountingClass: 1,
        paymentMethod: 1,
        recordedAt: 1,
        shiftId: 1
      })
      .sort({ recordedAt: -1, _id: -1 })
      .session(context.session)
      .lean(),
    m.CashDrawerShift.countDocuments({ status: { $in: ['OPEN', 'CLOSING'] } }).session(context.session),
    m.CashDrawerShift.countDocuments({
      openedAt: { $gte: range.start, $lt: range.endExclusive }
    }).session(context.session)
  ]);
  return { transactions, openShifts, totalShifts };
}

export async function countSupplierDrawerTransactions(supplierId, context = {}) {
  const m = context.drawerModels ?? defaults;
  if (typeof m.CashDrawerTransaction.countDocuments !== 'function') return 0;
  return m.CashDrawerTransaction.countDocuments({ 'snapshots.supplierId': String(supplierId) }).session(context.session);
}

export async function recordOrderRefund(input, context = {}) {
  const valid = validatePublicPort(publicRefundSchema, input);
  const shift = await current(context);
  // DRW-D20: Unique refund sourceId shield to prevent { sourceType, sourceId } collision on partial or multiple refunds
  const refundSourceId =
    valid.sourceId ??
    (valid.refundId ? String(valid.refundId) : `REFUND-${valid.orderId}-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`);

  return createCashTransaction(
    {
      shiftId: shift._id,
      direction: 'OUT',
      amount: valid.amount,
      accountingClass: 'ORDER_REFUND',
      description: valid.description ?? `استرجاع نقدية للطلب ${valid.orderNumber ?? valid.orderId}`,
      sourceType: 'ORDER_REFUND',
      sourceId: refundSourceId,
      paymentMethod: valid.paymentMethod ?? 'CASH',
      reason: valid.reason ?? 'استرجاع طلب',
      expectedVersion: shift.version,
      snapshots: { orderId: String(valid.orderId), ...(valid.snapshots || {}) }
    },
    context
  );
}

// DRW-05 & DRW-S15: Multi-Payment & Split Payment Ledger Integration
export async function recordOrderPayment(input, context = {}) {
  const valid = validatePublicPort(publicPaymentSchema, input);
  let shift = await current(context);

  // Split payments support
  if (Array.isArray(valid.splits) && valid.splits.length > 0) {
    const results = [];
    for (let i = 0; i < valid.splits.length; i++) {
      const split = valid.splits[i];
      const method = split.paymentMethod || 'CASH';
      const splitSourceId =
        split.sourceId ||
        `${valid.orderId}-${method}-${i + 1}-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`;

      const res = await createCashTransaction(
        {
          shiftId: shift._id,
          direction: 'IN',
          amount: split.amount,
          accountingClass: 'ORDER_PAYMENT',
          description: valid.description || `سداد طلب #${valid.orderNumber || valid.orderId} (${method})`,
          sourceType: 'ORDER',
          sourceId: splitSourceId,
          paymentMethod: method,
          reason: split.reason || valid.reason || 'سداد طلب بالتقسيم',
          expectedVersion: shift.version,
          snapshots: {
            orderId: String(valid.orderId),
            orderNumber: valid.orderNumber,
            splitIndex: i + 1,
            splitTotal: valid.splits.length,
            ...(valid.snapshots || {})
          }
        },
        context
      );
      if (res?.shift) {
        shift = res.shift;
      }
      results.push(res);
    }
    return {
      success: true,
      splitCount: results.length,
      transactions: results.map((r) => r.transaction),
      shift
    };
  }

  // Single payment method
  const method = valid.paymentMethod || 'CASH';
  const sourceId = valid.sourceId ? String(valid.sourceId) : String(valid.orderId);
  return createCashTransaction(
    {
      shiftId: shift._id,
      direction: 'IN',
      amount: valid.amount,
      accountingClass: 'ORDER_PAYMENT',
      description: valid.description || `سداد طلب #${valid.orderNumber || valid.orderId} (${method})`,
      sourceType: 'ORDER',
      sourceId,
      paymentMethod: method,
      reason: valid.reason || 'سداد طلب',
      expectedVersion: shift.version,
      snapshots: {
        orderId: String(valid.orderId),
        orderNumber: valid.orderNumber,
        ...(valid.snapshots || {})
      }
    },
    context
  );
}

export async function createBatchSourceCashTransactions(entries = [], context = {}) {
  let shift = await current(context);
  const results = [];
  for (const entry of entries) {
    const res = await createCashTransaction(
      {
        shiftId: shift._id,
        direction: entry.direction,
        amount: entry.amount,
        accountingClass: entry.accountingClass,
        description: entry.description,
        sourceType: entry.sourceType,
        sourceId: entry.sourceId,
        paymentMethod: entry.paymentMethod ?? 'CASH',
        expectedVersion: shift.version,
        snapshots: entry.snapshots
      },
      context
    );
    if (res?.shift) {
      shift = res.shift;
    }
    results.push(res);
  }
  return results;
}

// DRW-S09: Batch Cash Settlement Port for Delivery Agents & Multiple Orders
export async function createBatchDeliverySettlements(delegateId, settlements = [], context = {}) {
  if (!delegateId) {
    throw new ApiError({
      code: 'INVALID_DELEGATE_ID',
      status: 400,
      messageAr: 'معرف مندوب التوصيل مطلوب'
    });
  }
  const entries = settlements.map((s, idx) => ({
    direction: 'IN',
    amount: s.amount,
    accountingClass: s.accountingClass || 'DELIVERY_CASH',
    description: s.description || `تسوية نقدية لمندوب توصيل - طلب #${s.orderNo || s.orderId || idx + 1}`,
    sourceType: 'DELIVERY_ORDER',
    sourceId: String(s.orderId || `${delegateId}-${Date.now()}-${idx + 1}`),
    paymentMethod: s.paymentMethod || 'CASH',
    snapshots: { delegateId: String(delegateId), orderId: String(s.orderId || '') }
  }));

  return createBatchSourceCashTransactions(entries, context);
}

export async function getDrawerHealthProbe(context = {}) {
  const m = context.drawerModels ?? defaults;
  const now = context.now ?? new Date();
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const closingTooLongThreshold = new Date(now.getTime() - 30 * 60 * 1000);

  const runLean = (val) => (typeof val?.lean === 'function' ? val.lean() : val);

  const [openShifts, stuckClosing, activeShift] = await Promise.all([
    typeof m.CashDrawerShift.find === 'function'
      ? runLean(m.CashDrawerShift.find({ status: 'OPEN', openedAt: { $lte: dayAgo } }))
      : [],
    typeof m.CashDrawerShift.find === 'function'
      ? runLean(m.CashDrawerShift.find({ status: 'CLOSING', updatedAt: { $lte: closingTooLongThreshold } }))
      : [],
    typeof m.CashDrawerShift.findOne === 'function'
      ? runLean(m.CashDrawerShift.findOne({ status: 'OPEN', drawerKey: 'CAFE_MAIN_DRAWER' }))
      : null
  ]);

  const invariantViolations = [];

  // Check 1: 24h unclosed shifts
  if ((openShifts?.length ?? 0) > 0) {
    invariantViolations.push({
      type: 'UNCLOSED_24H_SHIFT',
      count: openShifts.length,
      shiftIds: openShifts.map((s) => s._id)
    });
  }

  // Check 2: Stuck closing shifts (>30 min)
  if ((stuckClosing?.length ?? 0) > 0) {
    invariantViolations.push({
      type: 'STUCK_CLOSING_SHIFT',
      count: stuckClosing.length,
      shiftIds: stuckClosing.map((s) => s._id)
    });
  }

  // Check 3: Active shift ledger balance reconciliation (DRW-S12)
  let ledgerDelta = '0';
  let ledgerConsistent = true;
  if (activeShift && typeof m.CashDrawerTransaction.find === 'function') {
    const txQuery = m.CashDrawerTransaction.find({ shiftId: activeShift._id });
    const txRows = typeof txQuery?.lean === 'function' ? await txQuery.lean() : await txQuery;
    let calculatedBalance = activeShift.openingBalance;
    for (const tx of txRows || []) {
      const isCash = !tx.paymentMethod || tx.paymentMethod === 'CASH';
      if (isCash) {
        if (tx.direction === 'IN') {
          calculatedBalance = add(calculatedBalance, tx.amount);
        } else {
          calculatedBalance = subtract(calculatedBalance, tx.amount);
        }
      }
    }
    ledgerDelta = subtract(activeShift.expectedClosingBalance, calculatedBalance);
    if (compare(ledgerDelta, '0') !== 0) {
      ledgerConsistent = false;
      invariantViolations.push({
        type: 'BALANCE_DIVERGENCE',
        shiftId: activeShift._id,
        expectedBalance: toApiString(activeShift.expectedClosingBalance),
        calculatedBalance: toApiString(calculatedBalance),
        delta: toApiString(ledgerDelta)
      });
    }
  }

  const isHealthy = invariantViolations.length === 0;

  return {
    status: isHealthy ? 'HEALTHY' : 'DEGRADED',
    healthy: isHealthy,
    unclosed24hShifts: openShifts?.length ?? 0,
    stuckClosingShifts: stuckClosing?.length ?? 0,
    activeShiftId: activeShift?._id ? String(activeShift._id) : null,
    ledgerReconciliation: {
      verified: Boolean(activeShift),
      delta: toApiString(ledgerDelta),
      consistent: ledgerConsistent
    },
    invariantViolations,
    timestamp: now.toISOString()
  };
}

export { changeSupplierSettlement, reverseSupplierSettlementCompensating } from './drawer-supplier.service.js';
export { createCashTransaction } from './drawer.service.js';
export {
  exportShiftJournal,
  generateShiftJournalEntry,
  verifyJournalBalance
} from './drawer-journal.adapter.js';
export { invalidateDrawerCache, getDrawerCacheStats } from './drawer.queries.js';
