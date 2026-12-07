import { add, multiply, roundMoney, toDecimal128, compare } from '../../platform/database/decimal.js';

/**
 * PUR-C01: Pure Domain Core for Purchase calculations
 * Free of MongoDB, Mongoose, or network side effects.
 */

/**
 * Calculates line totals and small unit quantities for purchase items.
 */
export function calculateLineAmounts(quantityLarge, largeUnitPrice, conversionFactor) {
  const quantitySmall = multiply(quantityLarge, conversionFactor);
  const lineTotal = roundMoney(multiply(quantityLarge, largeUnitPrice));
  return {
    quantitySmall,
    lineTotal
  };
}

/**
 * Calculates group subtotal by summing line items.
 */
export function calculateGroupSubtotal(items) {
  return items.reduce((sum, item) => {
    const total = item.lineTotal != null ? item.lineTotal : multiply(item.quantityLarge, item.largeUnitPrice);
    return add(sum, total);
  }, '0');
}

/**
 * Checks price fluctuation percentage between current unit price and last purchase price.
 * Returns { isFluctuating: boolean, ratio: number, percentDiff: number }
 */
export function evaluatePriceFluctuation(currentPrice, lastPrice, thresholdRatio = 1.2) {
  if (!lastPrice || compare(lastPrice, '0') <= 0 || !currentPrice || compare(currentPrice, '0') <= 0) {
    return { isFluctuating: false, ratio: 1, percentDiff: 0 };
  }
  const curr = Number(currentPrice);
  const prev = Number(lastPrice);
  const ratio = curr / prev;
  const percentDiff = Math.round((ratio - 1) * 100);
  const isFluctuating = curr > prev * thresholdRatio;
  return {
    isFluctuating,
    ratio,
    percentDiff
  };
}
