import { DateTime } from 'luxon';
import { PurchaseGroup, PurchaseItem, SupplierPurchaseInvoice } from './purchase.models.js';

const defaults = { PurchaseGroup, PurchaseItem, SupplierPurchaseInvoice };

/**
 * PUR-S19: Annual Archival Pipeline for Cold / Closed Purchase Records
 * Archives completed purchase groups older than cutoffYears (default: 2 years).
 */
export async function archiveHistoricalPurchases(options = {}, context = {}) {
  const models = context.purchaseModels ?? defaults;
  const cutoffYears = options.cutoffYears || 2;
  const cutoffDate = DateTime.now().setZone('Africa/Cairo').minus({ years: cutoffYears }).toJSDate();

  // Find fully registered purchase groups older than cutoff date
  const groupsToArchive = await models.PurchaseGroup.find({
    status: 'REGISTERED',
    registeredAt: { $lt: cutoffDate },
    deletedAt: null
  }).lean();

  if (groupsToArchive.length === 0) {
    return { archivedCount: 0, groupIds: [] };
  }

  const groupIds = groupsToArchive.map((g) => g._id);

  // In standard Mongo deployment, archival can flag items or move to an archive collection
  // Here we mark them with archivedAt timestamp for high-performance indexing exclusion
  const now = new Date();
  await models.PurchaseGroup.updateMany(
    { _id: { $in: groupIds } },
    { $set: { archivedAt: now, archivedBy: context.actorId } }
  );

  return {
    archivedCount: groupIds.length,
    groupIds: groupIds.map(String),
    cutoffDate: cutoffDate.toISOString()
  };
}
