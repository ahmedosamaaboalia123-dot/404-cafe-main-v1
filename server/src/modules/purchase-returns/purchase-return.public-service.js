/**
 * RET-C03 & RET-S09: Official Public Service Boundary for Module 10 (Purchase Returns & Vendor Debit).
 * All cross-module consumers (Purchases, Inventory, Suppliers, Reports) MUST import only from this file.
 */
export {
  PurchaseReturn,
  PurchaseReturnItem,
  RETURN_REASON_CODES,
  RETURN_SETTLEMENT_TYPES,
  RETURN_STATUSES
} from './purchase-return.models.js';
export { returnDto, returnItemDto, returnMovementDto } from './purchase-return.dtos.js';
export {
  createPurchaseReturn,
  validateReceiptHasNoActiveReturns,
  validateReturnItems,
  voidPurchaseReturn
} from './purchase-return.service.js';
export {
  getPurchaseReturnDetails,
  getPurchaseReturnPrintData,
  getPurchaseReturnsFinancialSummary,
  getPurchaseReturnsScreen
} from './purchase-return.queries.js';
export { createReturnBody, idParams, returnsQuery } from './purchase-return.validation.js';
