import {
  add,
  compare,
  divide,
  multiply,
  subtract,
  toApiString
} from '../../platform/database/decimal.js';

/**
 * PRD-C01 & PRD-F16: Pure mathematical calculation of gross ingredient quantity
 * including operational preparation loss percentage (prepLossPercent).
 */
export function applyPrepLossQuantity(quantitySmall, prepLossPercent = 0) {
  const baseQty = toApiString(quantitySmall ?? '0');
  const lossNum = Number(prepLossPercent ?? 0);
  if (!Number.isFinite(lossNum) || lossNum <= 0) {
    return baseQty;
  }
  const factor = add('1', divide(String(lossNum), '100', 8));
  return toApiString(multiply(baseQty, factor));
}

/**
 * PRD-C01 & PRD-C07: Pure mathematical calculation of cost, profit, and margin percentage
 * from sellingPrice and totalCost using strict decimal comparison (compare(price, '0') <= 0).
 */
export function computeProductMarginAndProfit(sellingPrice, totalCost) {
  const cost = toApiString(totalCost ?? '0');
  const price = toApiString(sellingPrice ?? '0');
  const profit = subtract(price, cost);
  const margin =
    compare(price, '0') <= 0 ? '0' : multiply(divide(profit, price, 8), '100');
  return {
    cost: toApiString(cost),
    profit: toApiString(profit),
    margin: toApiString(margin)
  };
}

/**
 * PRD-F05, PRD-C01 & PRD-C07: Pure fallback cost calculation for a single ingredient
 * using referenceLargeUnitPrice / conversionFactor when FIFO batches are depleted.
 */
export function calculateReferenceIngredientCost(quantitySmall, material, prepLossPercent = 0) {
  if (!material || material.referenceLargeUnitPrice == null || material.conversionFactor == null) {
    return null;
  }
  const refPrice = toApiString(material.referenceLargeUnitPrice);
  const factor = toApiString(material.conversionFactor);
  if (compare(factor, '0') <= 0 || compare(refPrice, '0') < 0) {
    return null;
  }
  const effectiveQuantitySmall = applyPrepLossQuantity(quantitySmall, prepLossPercent);
  const unitCostSmall = divide(refPrice, factor, 8);
  const inventoryValue = multiply(unitCostSmall, effectiveQuantitySmall);
  return {
    materialId: String(material._id ?? material.id ?? ''),
    batchId: null,
    quantitySmall: effectiveQuantitySmall,
    unitCostSmall: toApiString(unitCostSmall),
    inventoryValue: toApiString(inventoryValue),
    costSource: 'REFERENCE_FALLBACK'
  };
}

/**
 * PRD-F05 & PRD-C01: Pure evaluation of a full recipe's reference fallback cost
 * given its ingredients and a Map (or array) of RawMaterial documents.
 */
export function evaluateReferenceRecipeCost(ingredients = [], materialsById = new Map()) {
  if (!Array.isArray(ingredients) || ingredients.length === 0) {
    return { complete: false, cost: null, simulatedAllocations: [] };
  }
  const map =
    materialsById instanceof Map
      ? materialsById
      : new Map(
          (Array.isArray(materialsById) ? materialsById : []).map((m) => [
            String(m._id ?? m.id),
            m
          ])
        );
  let totalCost = '0';
  const simulatedAllocations = [];
  for (const ing of ingredients) {
    const mat = ing.material ?? map.get(String(ing.materialId));
    const itemCost = calculateReferenceIngredientCost(
      ing.quantitySmall,
      mat,
      ing.prepLossPercent ?? 0
    );
    if (!itemCost) {
      return { complete: false, cost: null, simulatedAllocations: [] };
    }
    totalCost = add(totalCost, itemCost.inventoryValue);
    simulatedAllocations.push(itemCost);
  }
  return {
    complete: true,
    cost: toApiString(totalCost),
    simulatedAllocations
  };
}
