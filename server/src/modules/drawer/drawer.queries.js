import { DateTime } from 'luxon';
import { buildPageMeta, buildSkipLimit, parsePage } from '../../platform/database/pagination.js';
import { ApiError } from '../../platform/http/api-error.js';
import { CashDrawerShift, CashDrawerTransaction, DrawerShiftAlert } from './drawer.models.js';
import { shiftDto, transactionDto } from './drawer.service.js';
import { toApiString } from '../../platform/database/decimal.js';
import {
  buildMovementVoucherPayload,
  buildMovementVoucherHtml
} from './drawer-receipt.adapter.js';

const d = { CashDrawerShift, CashDrawerTransaction, DrawerShiftAlert };
const PRINT_TRANSACTION_LIMIT = 2000;
const mapTransactions = (rows) => (Array.isArray(rows) ? rows.map((row) => transactionDto(row)) : []);

export async function listShifts(f = {}, c = {}) {
  const m = c.drawerModels ?? d,
    { page, limit } = parsePage(f),
    { skip } = buildSkipLimit({ page, limit }),
    match = {
      ...(f.status ? { status: f.status } : {}),
      ...(f.from || f.to
        ? {
            openedAt: {
              ...(f.from ? { $gte: new Date(f.from) } : {}),
              ...(f.to
                ? {
                    $lte: DateTime.fromISO(f.to).isValid
                      ? DateTime.fromISO(f.to).endOf('day').toJSDate()
                      : new Date(f.to)
                  }
                : {})
            }
          }
        : {})
    };
  const [rows, totalItems] = await Promise.all([
    m.CashDrawerShift.find(match).sort({ openedAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    m.CashDrawerShift.countDocuments(match)
  ]);
  return {
    items: rows.map(shiftDto),
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { openedAt: -1 } })
  };
}

async function loadShiftOrThrow(m, id) {
  const shift = await m.CashDrawerShift.findById(id).lean();
  if (!shift)
    throw new ApiError({
      code: 'DRAWER_SHIFT_NOT_FOUND',
      status: 404,
      messageAr: 'الوردية غير موجودة'
    });
  return shift;
}

export async function getShiftPaymentMethodBreakdown(m, shiftId, session = undefined) {
  const breakdown = {
    CASH: '0',
    CARD: '0',
    INSTAPAY: '0',
    WALLET: '0',
    total: '0'
  };

  if (typeof m.CashDrawerTransaction?.aggregate === 'function') {
    try {
      const pipeline = [
        { $match: { shiftId, direction: 'IN' } },
        { $group: { _id: '$paymentMethod', total: { $sum: '$amount' } } }
      ];
      const aggCall = m.CashDrawerTransaction.aggregate(pipeline);
      if (session && typeof aggCall?.session === 'function') {
        aggCall.session(session);
      }
      const rawRes = typeof aggCall?.exec === 'function' ? await aggCall.exec() : await aggCall;
      if (Array.isArray(rawRes)) {
        let sumTotal = 0;
        for (const row of rawRes) {
          const method = (row._id || 'CASH').toUpperCase();
          const amtStr = toApiString(row.total);
          if (breakdown[method] !== undefined) {
            breakdown[method] = amtStr;
          }
          sumTotal += Number(amtStr) || 0;
        }
        breakdown.total = toApiString(sumTotal);
        return breakdown;
      }
    } catch {
      // Fallback to find
    }
  }

  // Fallback if aggregate not supported or mock
  if (typeof m.CashDrawerTransaction?.find === 'function') {
    let q = m.CashDrawerTransaction.find({ shiftId, direction: 'IN' });
    if (session && typeof q?.session === 'function') {
      q = q.session(session);
    }
    const rows = typeof q?.lean === 'function' ? await q.lean() : await q;
    if (Array.isArray(rows)) {
      let sumTotal = 0;
      for (const r of rows) {
        const method = (r.paymentMethod || 'CASH').toUpperCase();
        const amtStr = toApiString(r.amount);
        const num = Number(amtStr) || 0;
        if (breakdown[method] !== undefined) {
          breakdown[method] = toApiString(Number(breakdown[method]) + num);
        }
        sumTotal += num;
      }
      breakdown.total = toApiString(sumTotal);
    }
  }

  return breakdown;
}

export async function getShift(id, c = {}) {
  const m = c.drawerModels ?? d,
    shift = await loadShiftOrThrow(m, id);
  const [transactions, alerts, paymentBreakdown] = await Promise.all([
    m.CashDrawerTransaction.find({ shiftId: id }).sort({ sequenceNo: -1 }).limit(10).lean(),
    m.DrawerShiftAlert.find({ shiftId: id }).sort({ thresholdHours: -1 }).limit(10).lean(),
    getShiftPaymentMethodBreakdown(m, shift._id)
  ]);
  return {
    shift: shiftDto(shift),
    summary: {
      transactionCount: shift.transactionCount,
      byPaymentMethod: paymentBreakdown
    },
    transactions: {
      items: mapTransactions(transactions)
    },
    alerts: { items: alerts }
  };
}

// DRW-S11: In-Memory Short-Lived POS Screen Cache (<2ms SLA) with write invalidation
const posScreenCache = new Map();
const DEFAULT_CACHE_TTL_MS = 5000; // 5 seconds default TTL

export function invalidateDrawerCache(drawerKey = 'CAFE_MAIN_DRAWER') {
  if (!drawerKey || drawerKey === '*') {
    posScreenCache.clear();
  } else {
    for (const key of posScreenCache.keys()) {
      if (key.includes(drawerKey) || key.startsWith('CAFE_MAIN_DRAWER')) {
        posScreenCache.delete(key);
      }
    }
  }
}

export function getDrawerCacheStats() {
  return {
    size: posScreenCache.size,
    keys: Array.from(posScreenCache.keys())
  };
}

export async function getDrawerScreen(c = {}) {
  const isBlind = !(
    c.isRootAdmin ||
    c.role === 'Admin' ||
    c.role === 'Manager' ||
    c.permissions?.includes?.('*') ||
    c.permissions?.includes?.('drawer.manage') ||
    c.permissions?.includes?.('drawer.view_reconciliation') ||
    c.permissions?.includes?.('employees.permissions.manage') ||
    c.permissions?.includes?.('reports.read')
  );

  const drawerKey = c.drawerKey || 'CAFE_MAIN_DRAWER';
  const cacheKey = `${drawerKey}:${c.actorId || 'anon'}:${isBlind}`;
  const now = Date.now();

  // DRW-S11: Serve from in-memory cache if valid and not explicitly skipped
  const canUseCache = c.skipCache !== true && (!c.drawerModels || c.useCache === true);
  if (canUseCache && posScreenCache.has(cacheKey)) {
    const cached = posScreenCache.get(cacheKey);
    if (now - cached.cachedAt < (c.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS)) {
      return { ...cached.data, fromCache: true };
    }
    posScreenCache.delete(cacheKey);
  }

  const m = c.drawerModels ?? d;

  const shift = await m.CashDrawerShift.findOne({
    status: 'OPEN',
    $or: [{ drawerKey: 'CAFE_MAIN_DRAWER' }, { scopeId: c.actorId }]
  })
    .sort({ openedAt: -1 })
    .lean();

  let hasUnsettledOrders = false;
  let hasOccupiedTables = false;
  let recentTransactions = [];
  let openShiftAlerts = [];
  let paymentBreakdown = { CASH: '0', CARD: '0', INSTAPAY: '0', WALLET: '0', total: '0' };

  if (shift) {
    // DRW-C03: Zero Serial Waterfall - execute all secondary queries concurrently via Promise.all
    const ordersPromise = typeof c.ordersPort?.hasUnsettledShiftOrders === 'function'
      ? Promise.resolve(c.ordersPort.hasUnsettledShiftOrders(shift._id, c)).catch(() => false)
      : Promise.resolve(false);

    const tablesPromise = typeof c.tablesPort?.hasActiveOccupiedTables === 'function'
      ? Promise.resolve(c.tablesPort.hasActiveOccupiedTables(c)).catch(() => false)
      : Promise.resolve(false);

    const txPromise = m.CashDrawerTransaction.find({ shiftId: shift._id })
      .sort({ sequenceNo: -1 })
      .limit(10)
      .lean();

    const alertsPromise = m.DrawerShiftAlert.find({ shiftId: shift._id })
      .sort({ thresholdHours: -1 })
      .limit(10)
      .lean();

    const breakdownPromise = getShiftPaymentMethodBreakdown(m, shift._id);

    const [unsettled, occupied, txRows, alertRows, breakdown] = await Promise.all([
      ordersPromise,
      tablesPromise,
      txPromise,
      alertsPromise,
      breakdownPromise
    ]);

    hasUnsettledOrders = Boolean(unsettled);
    hasOccupiedTables = Boolean(occupied);
    recentTransactions = mapTransactions(txRows);
    openShiftAlerts = alertRows ?? [];
    paymentBreakdown = breakdown;

    // DRW-D17: Consistent Read Snapshot Shield
    // If concurrent transactions were committed between finding shift and finding txRows,
    // ensure shift balance reflects the latest transaction balanceAfter to prevent Phantom Reads.
    if (txRows.length > 0 && txRows[0].balanceAfter != null) {
      if ((txRows[0].sequenceNo || 0) > (shift.transactionCount || 0)) {
        shift.expectedClosingBalance = txRows[0].balanceAfter;
        shift.transactionCount = txRows[0].sequenceNo;
      }
    }
  }

  const shiftData = shift ? shiftDto(shift, { isBlind }) : null;

  const result = {
    currentShift: shiftData,
    summary: shift
      ? {
          balance: isBlind ? null : shiftData.expectedClosingBalance,
          cashIn: shiftData.totalCashIn,
          cashOut: shiftData.totalCashOut,
          byPaymentMethod: paymentBreakdown
        }
      : null,
    preClose: {
      hasUnsettledOrders,
      hasOccupiedTables,
      canClose: !hasUnsettledOrders && !hasOccupiedTables
    },
    recentTransactions: {
      items: recentTransactions
    },
    openShiftAlerts: {
      items: openShiftAlerts
    },
    permissions: { canOpen: !shift, canMove: Boolean(shift), canClose: Boolean(shift) }
  };

  if (canUseCache) {
    posScreenCache.set(cacheKey, { cachedAt: now, data: result });
  }

  return result;
}

export async function getPrintData(id, c = {}) {
  const m = c.drawerModels ?? d;
  const shift = await loadShiftOrThrow(m, id);
  const [transactions, alerts, paymentBreakdown] = await Promise.all([
    m.CashDrawerTransaction.find({ shiftId: id })
      .sort({ sequenceNo: 1, _id: 1 })
      .limit(PRINT_TRANSACTION_LIMIT)
      .lean(),
    m.DrawerShiftAlert.find({ shiftId: id }).sort({ thresholdHours: -1 }).limit(10).lean(),
    getShiftPaymentMethodBreakdown(m, shift._id)
  ]);
  const dto = shiftDto(shift);
  return {
    documentType: 'CASH_DRAWER_SHIFT',
    shift: dto,
    transactions: mapTransactions(transactions),
    totals: { transactionCount: shift.transactionCount },
    byPaymentMethod: paymentBreakdown,
    reconciliation: {
      status: dto.reconciliationStatus,
      difference: dto.reconciliationDifference,
      shortage: dto.shortageAmount,
      surplus: dto.surplusAmount
    },
    alerts,
    generatedAt: new Date().toISOString()
  };
}

// DRW-08 & DRW-S08: Instant Thermal Voucher Print Query
export async function getMovementPrintData(transactionId, c = {}) {
  const m = c.drawerModels ?? d;
  const tx = await m.CashDrawerTransaction.findById(transactionId).lean();
  if (!tx) {
    throw new ApiError({
      code: 'TRANSACTION_NOT_FOUND',
      status: 404,
      messageAr: 'حركة الدرج المطلوبة غير موجودة'
    });
  }
  const shift = (await m.CashDrawerShift.findById(tx.shiftId).lean()) || {};
  const voucherData = buildMovementVoucherPayload(tx, shift, c.brandConfig);
  const voucherHtml = buildMovementVoucherHtml(voucherData);
  return {
    ...voucherData,
    html: voucherHtml
  };
}

export async function listShiftTransactions(id, filters = {}, c = {}) {
  const m = c.drawerModels ?? d,
    { page, limit } = parsePage(filters),
    { skip } = buildSkipLimit({ page, limit });
  const match = {
    shiftId: id,
    ...(filters.direction ? { direction: filters.direction } : {}),
    ...(filters.paymentMethod ? { paymentMethod: filters.paymentMethod } : {}),
    ...(filters.sourceType ? { sourceType: filters.sourceType } : {}),
    ...(filters.accountingClass ? { accountingClass: filters.accountingClass } : {}),
    ...(filters.search
      ? {
          description: {
            $regex: filters.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
            $options: 'i'
          }
        }
      : {})
  };

  if (filters.from || filters.to) {
    match.recordedAt = {};
    if (filters.from) match.recordedAt.$gte = new Date(filters.from);
    if (filters.to) {
      const toDate = new Date(filters.to);
      toDate.setHours(23, 59, 59, 999);
      match.recordedAt.$lte = toDate;
    }
  }

  const [rows, totalItems] = await Promise.all([
    m.CashDrawerTransaction.find(match).sort({ sequenceNo: -1 }).skip(skip).limit(limit).lean(),
    m.CashDrawerTransaction.countDocuments(match)
  ]);
  return {
    items: mapTransactions(rows),
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { sequenceNo: -1 } })
  };
}

export async function listShiftAlerts(id, filters = {}, c = {}) {
  const m = c.drawerModels ?? d,
    { page, limit } = parsePage(filters),
    { skip } = buildSkipLimit({ page, limit });
  const [rows, totalItems] = await Promise.all([
    m.DrawerShiftAlert.find({ shiftId: id })
      .sort({ thresholdHours: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    m.DrawerShiftAlert.countDocuments({ shiftId: id })
  ]);
  return {
    items: rows,
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { thresholdHours: -1 } })
  };
}

// DRW-10: Realtime Shift Financial KPIs Bar (MongoDB Aggregation Pipeline)
export async function getShiftFinancialKpis(id, c = {}) {
  const m = c.drawerModels ?? d;
  const shift = await loadShiftOrThrow(m, id);
  const now = c.now ?? new Date();

  let cashSales = '0';
  let supplierPayments = '0';
  let pettyCashExpenses = '0';
  let manualIn = '0';
  let manualOut = '0';

  if (typeof m.CashDrawerTransaction.aggregate === 'function') {
    const aggCall = m.CashDrawerTransaction.aggregate([
      { $match: { shiftId: shift._id } },
      {
        $facet: {
          cashSales: [
            {
              $match: {
                direction: 'IN',
                $and: [
                  {
                    $or: [
                      { accountingClass: 'ORDER_PAYMENT' },
                      { accountingClass: 'COD_SETTLEMENT' },
                      { sourceType: 'ORDER' },
                      { sourceType: 'COD_PAYMENT_SETTLEMENT' }
                    ]
                  },
                  {
                    $or: [
                      { paymentMethod: 'CASH' },
                      { paymentMethod: { $exists: false } },
                      { paymentMethod: null }
                    ]
                  }
                ]
              }
            },
            { $group: { _id: null, total: { $sum: '$amount' } } }
          ],
          supplierPayments: [
            {
              $match: {
                $or: [
                  { accountingClass: 'SUPPLIER_DEBT_PAYMENT' },
                  { sourceType: 'SUPPLIER_ACCOUNT_ENTRY' },
                  { sourceType: 'SUPPLIER' }
                ],
                direction: 'OUT'
              }
            },
            { $group: { _id: null, total: { $sum: '$amount' } } }
          ],
          pettyCashExpenses: [
            {
              $match: {
                $or: [
                  { accountingClass: 'EXPENSE' },
                  { sourceType: 'EXPENSE' }
                ],
                direction: 'OUT'
              }
            },
            { $group: { _id: null, total: { $sum: '$amount' } } }
          ],
          manualIn: [
            { $match: { sourceType: 'MANUAL', direction: 'IN' } },
            { $group: { _id: null, total: { $sum: '$amount' } } }
          ],
          manualOut: [
            { $match: { sourceType: 'MANUAL', direction: 'OUT' } },
            { $group: { _id: null, total: { $sum: '$amount' } } }
          ]
        }
      }
    ]);
    const rawRes = typeof aggCall?.exec === 'function' ? await aggCall.exec() : await aggCall;
    const aggResult = Array.isArray(rawRes) ? rawRes[0] : rawRes;

    const extractTotal = (arr) => (arr?.[0]?.total ? toApiString(arr[0].total) : '0');
    if (aggResult) {
      cashSales = extractTotal(aggResult.cashSales);
      supplierPayments = extractTotal(aggResult.supplierPayments);
      pettyCashExpenses = extractTotal(aggResult.pettyCashExpenses);
      manualIn = extractTotal(aggResult.manualIn);
      manualOut = extractTotal(aggResult.manualOut);
    }
  } else {
    // Fallback for mocked non-aggregating test models
    const rows = (await m.CashDrawerTransaction.find({ shiftId: shift._id }).lean?.()) ?? (await m.CashDrawerTransaction.find({ shiftId: shift._id }));
    if (Array.isArray(rows)) {
      for (const r of rows) {
        const amt = toApiString(r.amount);
        const isCash = !r.paymentMethod || r.paymentMethod === 'CASH';
        if (r.direction === 'IN' && (r.accountingClass === 'ORDER_PAYMENT' || r.sourceType === 'ORDER') && isCash) {
          cashSales = toApiString(Number(cashSales) + Number(amt));
        } else if (r.direction === 'OUT' && (r.accountingClass === 'SUPPLIER_DEBT_PAYMENT' || r.sourceType === 'SUPPLIER' || r.sourceType === 'SUPPLIER_ACCOUNT_ENTRY')) {
          supplierPayments = toApiString(Number(supplierPayments) + Number(amt));
        } else if (r.direction === 'OUT' && (r.accountingClass === 'EXPENSE' || r.sourceType === 'EXPENSE')) {
          pettyCashExpenses = toApiString(Number(pettyCashExpenses) + Number(amt));
        } else if (r.sourceType === 'MANUAL' && r.direction === 'IN') {
          manualIn = toApiString(Number(manualIn) + Number(amt));
        } else if (r.sourceType === 'MANUAL' && r.direction === 'OUT') {
          manualOut = toApiString(Number(manualOut) + Number(amt));
        }
      }
    }
  }

  const elapsedSeconds = Math.max(
    0,
    Math.floor(((shift.closedAt ? new Date(shift.closedAt) : now).getTime() - new Date(shift.openedAt).getTime()) / 1000)
  );

  return {
    shiftId: String(shift._id),
    shiftNo: shift.shiftNo,
    status: shift.status,
    currency: shift.currency ?? 'EGP',
    openingBalance: toApiString(shift.openingBalance),
    cashSales,
    supplierPayments,
    pettyCashExpenses,
    manualIn,
    manualOut,
    totalCashIn: toApiString(shift.totalCashIn),
    totalCashOut: toApiString(shift.totalCashOut),
    currentNetCash: toApiString(shift.expectedClosingBalance),
    elapsedSeconds,
    openedAt: shift.openedAt,
    closedAt: shift.closedAt ?? null
  };
}
