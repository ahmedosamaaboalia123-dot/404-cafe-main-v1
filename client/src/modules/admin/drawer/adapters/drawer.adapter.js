import { readPageMeta } from '../../../../api/pagination.js';

export const toShift = (x = {}) => ({
  ...x,
  id: String(x.id || ''),
  openingBalance: String(x.openingBalance ?? '0'),
  totalCashIn: String(x.totalCashIn ?? x.cashIn ?? '0'),
  totalCashOut: String(x.totalCashOut ?? x.cashOut ?? '0'),
  expectedClosingBalance: String(x.expectedClosingBalance ?? x.expectedBalance ?? '0'),
  actualClosingBalance: x.actualClosingBalance == null ? null : String(x.actualClosingBalance),
  reconciliationDifference: x.reconciliationDifference == null ? null : String(x.reconciliationDifference),
  version: Number(x.version ?? x.expectedVersion ?? 0),
  // DRW-S19: Legacy compatibility aliases preventing runtime crashes
  expectedBalance: String(x.expectedClosingBalance ?? x.expectedBalance ?? '0'),
  cashIn: String(x.totalCashIn ?? x.cashIn ?? '0'),
  cashOut: String(x.totalCashOut ?? x.cashOut ?? '0'),
  expectedVersion: Number(x.version ?? x.expectedVersion ?? 0)
});

export const toTransaction = (x = {}) => ({
  ...x,
  id: String(x.id || ''),
  shiftId: String(x.shiftId || ''),
  amount: String(x.amount ?? '0'),
  balanceAfter: String(x.balanceAfter ?? '0'),
  balanceBefore: x.balanceBefore == null ? null : String(x.balanceBefore),
  paymentMethod: x.paymentMethod || 'CASH',
  reason: x.reason || ''
});

const page = (x = {}) => ({
  items: (x.items || []).map(toShift),
  pageMeta: readPageMeta(x.pageMeta, x.items?.length || 0)
});

export const toDrawerScreen = (x = {}) => ({
  currentShift: x.currentShift ? toShift(x.currentShift) : null,
  summary: x.summary,
  recentTransactions: (x.recentTransactions?.items || []).map(toTransaction),
  alerts: x.openShiftAlerts?.items || [],
  permissions: x.permissions || {}
});

export const toShiftPage = page;

export const toTransactionPage = (x = {}) => ({
  items: (x.items || []).map(toTransaction),
  pageMeta: readPageMeta(x.pageMeta, x.items?.length || 0)
});

// DRW-C19: ADR-09 Decimal Integrity - Exact integer/cents math avoiding float drift
export function calculateDisplayedDifference(counted, expected) {
  if (counted === '' || counted == null) return null;
  const countedStr = String(counted).trim();
  if (!countedStr) return null;
  const countedCents = Math.round(Number(countedStr) * 100);
  const expectedCents = Math.round(Number(expected || 0) * 100);
  if (isNaN(countedCents) || isNaN(expectedCents)) return null;
  return ((countedCents - expectedCents) / 100).toFixed(2);
}
