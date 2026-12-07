import {
  add,
  compare,
  decimal,
  divide,
  multiply,
  roundMoney,
  subtract,
  toApiString
} from '../../platform/database/decimal.js';
import { calculateDaysUntilExpiry } from '../warnings/warning-evaluator.js';
import { ApiError } from '../../platform/http/api-error.js';

export const DecimalMin = (a, b) => (a.lte(b) ? a : b);

export const cairoToday = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(now);

export const isExpiredOn = (expiryOn, businessToday) =>
  Boolean(expiryOn) && calculateDaysUntilExpiry(expiryOn, businessToday) < 0;

export const isExpiringSoon = (expiryOn, businessToday, alertDays = 3) => {
  if (!expiryOn) return false;
  const days = calculateDaysUntilExpiry(expiryOn, businessToday);
  return days >= 0 && days <= alertDays;
};

/**
 * INV-C01: Pure step validation (no side effects)
 */
export function assertStep(quantity, step) {
  if (!decimal(quantity).mod(decimal(step)).isZero()) {
    throw new ApiError({
      code: 'QUANTITY_STEP_MISMATCH',
      status: 422,
      messageAr: 'الكمية لا تطابق أقل خطوة مسموحة للمادة'
    });
  }
}

/**
 * INV-C01 & INV-D07: Calculate remaining value proportional to batch balance
 */
export function valueForExit(batch, quantity) {
  const remQty = toApiString(batch.remainingQuantitySmall);
  const remVal = toApiString(batch.remainingInventoryValue);
  
  if (compare(quantity, remQty) === 0) {
    return decimal(remVal);
  }
  return roundMoney(
    multiply(divide(remVal, remQty, 12), quantity)
  );
}

/**
 * INV-D07: Pure check that remaining stock does not exceed initial stock
 */
export function validateBatchRemainingStock(remainingSmall, initialSmall) {
  if (compare(remainingSmall, '0') < 0) {
    throw new ApiError({
      code: 'NEGATIVE_BATCH_STOCK',
      status: 422,
      messageAr: 'رصيد الدفعة المتبقي لا يمكن أن يكون سالباً'
    });
  }
  if (initialSmall != null && compare(remainingSmall, initialSmall) > 0) {
    throw new ApiError({
      code: 'BATCH_STOCK_EXCEEDS_INITIAL',
      status: 422,
      messageAr: 'رصيد الدفعة المتبقي لا يمكن أن يتجاوز الرصيد الافتتاحي'
    });
  }
  return true;
}

/**
 * INV-C01: Pure simulation of batch consumption across multiple batches
 */
export function simulateBatchConsumption(batches, neededQuantitySmall, businessToday = cairoToday()) {
  let needed = decimal(neededQuantitySmall);
  const plan = [];

  for (const batch of batches) {
    if (needed.lte(0)) break;
    const batchRemaining = decimal(batch.remainingQuantitySmall);
    if (batchRemaining.lte(0)) continue;

    const take = DecimalMin(needed, batchRemaining);
    const value = valueForExit(batch, take);
    const expired = isExpiredOn(batch.expiryOn, businessToday);
    const nearExpiry = isExpiringSoon(batch.expiryOn, businessToday, 3);

    plan.push({
      materialId: String(batch.materialId),
      batchId: String(batch._id),
      batchNumber: batch.batchNumber ?? null,
      quantitySmall: toApiString(take),
      inventoryValue: toApiString(value),
      unitCost: toApiString(divide(value, take, 12)),
      batchVersion: batch.version ?? 0,
      expiryOn: batch.expiryOn ?? null,
      expiredBatch: expired,
      expiringSoonBatch: nearExpiry,
      salePriority: batch.salePriority
    });

    needed = needed.minus(take);
  }

  return {
    plan,
    shortageSmall: needed.gt(0) ? toApiString(needed) : null,
    isSufficient: needed.lte(0)
  };
}

/**
 * INV-F15: Predict runway days of supply based on daily consumption rate
 */
export function calculateRunwayDays(currentStockSmall, dailyConsumptionRateSmall) {
  if (!dailyConsumptionRateSmall || compare(dailyConsumptionRateSmall, '0') <= 0) {
    return null;
  }
  const days = Number(toApiString(divide(currentStockSmall, dailyConsumptionRateSmall, 4)));
  return Math.max(0, Math.round(days * 10) / 10);
}

/**
 * INV-C09: DRY Single source of truth for quantity unit conversions
 */
export function toLargeUnitQuantity(quantitySmall, conversionFactor, decimals = 6) {
  if (quantitySmall == null || conversionFactor == null) return null;
  const factor = Number(conversionFactor);
  if (factor <= 0) return null;
  return toApiString(divide(quantitySmall, factor, decimals));
}

export function toSmallUnitQuantity(quantityLarge, conversionFactor) {
  if (quantityLarge == null || conversionFactor == null) return null;
  return toApiString(multiply(quantityLarge, conversionFactor));
}

/**
 * INV-S05: Domain calculation for Composite Raw Material production
 */
export function calculateCompositeYieldAndCost({
  consumedBatchesValue,
  additionalCosts = '0',
  consumedQuantitiesSmall = '0',
  unregisteredMaterialQuantitySmall = '0'
}) {
  const totalCost = add(consumedBatchesValue, additionalCosts);
  const totalOutputSmall = add(consumedQuantitiesSmall, unregisteredMaterialQuantitySmall);

  if (compare(totalOutputSmall, '0') <= 0) {
    throw new ApiError({
      code: 'INVALID_COMPOSITE_QUANTITY',
      status: 422,
      messageAr: 'الكمية الناتجة من التحضير يجب أن تكون أكبر من صفر'
    });
  }

  const unitCostSmall = divide(totalCost, totalOutputSmall, 12);
  return {
    totalCost: toApiString(totalCost),
    totalOutputSmall: toApiString(totalOutputSmall),
    unitCostSmall: toApiString(unitCostSmall)
  };
}
