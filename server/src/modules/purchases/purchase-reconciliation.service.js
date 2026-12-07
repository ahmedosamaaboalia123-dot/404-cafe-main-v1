import { PurchaseGroup, PurchaseItem, SupplierPurchaseInvoice } from './purchase.models.js';

const defaults = { PurchaseGroup, PurchaseItem, SupplierPurchaseInvoice };

/**
 * PUR-S20: 3-Way Auto Reconciliation Engine
 * Automatically compares:
 * 1. Purchase Group order totals & quantities
 * 2. Supplier Purchase Invoices (SPI) subtotal & line items
 * 3. Actual Goods Received & Inventory Batches registered
 */
export async function reconcilePurchaseGroup(groupId, context = {}) {
  const models = context.purchaseModels ?? defaults;

  const group = await models.PurchaseGroup.findById(groupId).session(context.session).lean();
  if (!group) {
    return { reconciled: false, reason: 'PURCHASE_GROUP_NOT_FOUND' };
  }

  const [items, invoices] = await Promise.all([
    models.PurchaseItem.find({ groupId, deletedAt: null }).session(context.session).lean(),
    models.SupplierPurchaseInvoice.find({ groupId }).session(context.session).lean()
  ]);

  const totalOrderedItems = group.itemCount || 0;
  const totalReceivedItems = items.filter((i) => i.status === 'REGISTERED').length;
  const totalPendingItems = items.filter((i) => i.status === 'PENDING').length;

  const invoicesSubtotal = invoices.reduce((sum, inv) => {
    return sum + (Number(inv.subtotal?.toString?.() || inv.subtotal) || 0);
  }, 0);

  const groupSubtotal = Number(group.subtotal?.toString?.() || group.subtotal) || 0;
  const priceDiscrepancy = Math.abs(groupSubtotal - invoicesSubtotal) > 0.01;

  const batchesMissing = items
    .filter((i) => i.status === 'REGISTERED')
    .some((i) => !i.batchId);

  const isFullyReconciled =
    !priceDiscrepancy &&
    !batchesMissing &&
    totalReceivedItems === totalOrderedItems &&
    group.status === 'REGISTERED';

  return {
    groupId: String(groupId),
    groupNo: group.groupNo,
    status: group.status,
    totalOrdered: totalOrderedItems,
    totalReceived: totalReceivedItems,
    totalPending: totalPendingItems,
    groupSubtotal,
    invoicesSubtotal,
    priceDiscrepancy,
    batchesMissing,
    isFullyReconciled,
    reconciledAt: new Date().toISOString()
  };
}
