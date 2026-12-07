import { PurchaseGroup, PurchaseItem, SupplierPurchaseInvoice } from './purchase.models.js';

const defaults = { PurchaseGroup, PurchaseItem, SupplierPurchaseInvoice };

/**
 * PUR-F10: Public service boundary for Purchases module
 * Enables external modules (e.g. inventory material deletion checks)
 * to query purchase relationships without direct internal model leaks.
 */
export async function countMaterialUsage(materialId, context = {}) {
  const models = context.purchaseModels ?? defaults;
  const count = await models.PurchaseItem.countDocuments({ materialId }).session(context.session);
  return count;
}

export {
  createPurchaseGroup,
  updatePurchaseGroup,
  deleteDraftPurchaseGroup,
  groupDto,
  itemDto
} from './purchase.service.js';

export {
  registerPurchaseItem,
  registerPurchaseItems,
  recomputePurchaseStatuses
} from './purchase-registration.service.js';

export {
  splitPurchaseGroupBySupplier,
  invoiceDto
} from './purchase-split.service.js';

export {
  reconcilePurchaseGroup
} from './purchase-reconciliation.service.js';

export {
  archiveHistoricalPurchases
} from './purchase-archival.service.js';

export {
  getPurchasesScreen,
  getPurchaseGroupDetails,
  getPurchaseGroupPrintData,
  getSupplierInvoicePrintData
} from './purchase.queries.js';
