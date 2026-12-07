import mongoose from 'mongoose';
import { add, toApiString } from '../../platform/database/decimal.js';
import { buildPageMeta, buildSkipLimit, parsePage } from '../../platform/database/pagination.js';
import { ApiError } from '../../platform/http/api-error.js';
import { returnDto, returnItemDto } from './purchase-return.dtos.js';
import { PurchaseReturn, PurchaseReturnItem } from './purchase-return.models.js';
const defaults = { PurchaseReturn, PurchaseReturnItem };
const toObjectIdIfValid = (val) =>
  typeof val === 'string' && mongoose.Types.ObjectId.isValid(val)
    ? new mongoose.Types.ObjectId(val)
    : val;
export async function getPurchaseReturnsScreen(filters = {}, context = {}) {
  const m = context.returnModels ?? defaults,
    { page, limit } = parsePage(filters),
    { skip } = buildSkipLimit({ page, limit });
  const match = {
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.from || filters.to
      ? {
          returnDate: {
            ...(filters.from ? { $gte: filters.from } : {}),
            ...(filters.to ? { $lte: filters.to } : {})
          }
        }
      : {})
  };
  const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let allowedReturnIds = null;

  // RET-C05: Use header supplierId / supplierSnapshot index when filtering by supplier, combining with item distinct when needed
  if (filters.supplierId || filters.supplierSearch || filters.search || filters.reasonCode) {
    const itemQuery = {};
    if (filters.supplierId) itemQuery['supplierSnapshot.id'] = String(filters.supplierId);
    if (filters.supplierSearch) {
      itemQuery['supplierSnapshot.name'] = {
        $regex: escapeRegex(filters.supplierSearch),
        $options: 'i'
      };
    }
    if (filters.reasonCode) {
      itemQuery.reasonCode = filters.reasonCode;
    }
    if (filters.search) {
      const rx = { $regex: escapeRegex(filters.search), $options: 'i' };
      itemQuery.$or = [
        { 'materialSnapshot.name': rx },
        { 'batchSnapshot.batchNumber': rx },
        { 'supplierSnapshot.name': rx }
      ];
    }
    allowedReturnIds =
      typeof m.PurchaseReturnItem.distinct === 'function'
        ? await m.PurchaseReturnItem.distinct('returnId', itemQuery)
        : [];
    if (filters.search) {
      const rx = { $regex: escapeRegex(filters.search), $options: 'i' };
      match.$or = [
        { _id: { $in: allowedReturnIds } },
        { returnNo: rx },
        { 'supplierSnapshot.name': rx }
      ];
    } else if (filters.supplierId && !filters.reasonCode) {
      match.$or = [
        { supplierId: toObjectIdIfValid(filters.supplierId) },
        { 'supplierSnapshot.id': String(filters.supplierId) },
        { _id: { $in: allowedReturnIds } }
      ];
    } else {
      match._id = { $in: allowedReturnIds };
    }
  }

  // RET-C06 & RET-D07: Single $facet aggregation pipeline in production to eliminate 3 concurrent DB round-trips (find + countDocuments + aggregate)
  // Exclude VOIDED returns from financial KPI sums unless explicitly filtering by status === 'VOIDED'
  const excludeVoidedFromFinancials = filters.status !== 'VOIDED';
  const financialExpr = (expr) =>
    excludeVoidedFromFinancials ? { $cond: [{ $eq: ['$status', 'VOIDED'] }, 0, expr] } : expr;
  const groupStage = {
    $group: {
      _id: null,
      count: { $sum: 1 },
      totalItemsCount: { $sum: financialExpr('$itemCount') },
      totalInventoryValue: { $sum: financialExpr('$totalInventoryValue') },
      netRefundValue: {
        $sum: financialExpr({ $ifNull: ['$netRefundValue', '$totalInventoryValue'] })
      },
      priceVariance: {
        $sum: financialExpr({ $ifNull: ['$priceVariance', 0] })
      }
    }
  };

  let items = [];
  let summaryRow = null;

  if (!context.returnModels) {
    const [facetResult] = await m.PurchaseReturn.aggregate([
      { $match: match },
      {
        $facet: {
          items: [{ $sort: { returnDate: -1, _id: -1 } }, { $skip: skip }, { $limit: limit }],
          totals: [groupStage]
        }
      }
    ]);
    items = facetResult?.items ?? [];
    summaryRow = facetResult?.totals?.[0] ?? null;
  } else {
    const [foundItems, totals] = await Promise.all([
      m.PurchaseReturn.find(match).sort({ returnDate: -1, _id: -1 }).skip(skip).limit(limit).lean(),
      m.PurchaseReturn.aggregate([{ $match: match }, groupStage])
    ]);
    if (totals?.[0]?.items && Array.isArray(totals[0].items)) {
      items = totals[0].items;
      summaryRow = totals[0].totals?.[0] ?? null;
    } else {
      items = foundItems;
      summaryRow = totals?.[0] ?? null;
    }
  }

  const summary = summaryRow ?? {
    count: 0,
    totalItemsCount: 0,
    totalInventoryValue: '0',
    netRefundValue: '0',
    priceVariance: '0'
  };
  const totalItems = summary.count ?? 0;
  return {
    summary: {
      count: summary.count,
      totalItemsCount: summary.totalItemsCount ?? 0,
      totalInventoryValue: toApiString(summary.totalInventoryValue ?? '0'),
      netRefundValue: toApiString(summary.netRefundValue ?? summary.totalInventoryValue ?? '0'),
      priceVariance: toApiString(summary.priceVariance ?? '0')
    },
    returns: items.map(returnDto),
    filters: {
      supplierId: filters.supplierId ?? null,
      supplierSearch: filters.supplierSearch ?? '',
      search: filters.search ?? '',
      reasonCode: filters.reasonCode ?? null
    },
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { returnDate: -1 } })
  };
}

/**
 * RET-S06: Financial summary query for Mod_Reports P&L and Inventory Valuation integration
 */
export async function getPurchaseReturnsFinancialSummary(filters = {}, context = {}) {
  const m = context.returnModels ?? defaults;
  const match = {
    status: filters.status ?? 'RETURNED',
    ...(filters.supplierId ? { supplierId: toObjectIdIfValid(filters.supplierId) } : {}),
    ...(filters.from || filters.to
      ? {
          returnDate: {
            ...(filters.from ? { $gte: filters.from } : {}),
            ...(filters.to ? { $lte: filters.to } : {})
          }
        }
      : {})
  };
  const rows = await m.PurchaseReturn.aggregate([
    { $match: match },
    {
      $group: {
        _id: null,
        returnCount: { $sum: 1 },
        totalItemsCount: { $sum: '$itemCount' },
        totalInventoryValue: { $sum: '$totalInventoryValue' },
        netRefundValue: { $sum: { $ifNull: ['$netRefundValue', '$totalInventoryValue'] } },
        restockingFee: { $sum: { $ifNull: ['$restockingFee', 0] } },
        priceVariance: { $sum: { $ifNull: ['$priceVariance', 0] } }
      }
    }
  ]);
  const agg = rows?.[0] ?? {};
  return {
    returnCount: agg.returnCount ?? 0,
    totalItemsCount: agg.totalItemsCount ?? 0,
    totalInventoryValue: toApiString(agg.totalInventoryValue ?? '0'),
    netRefundValue: toApiString(agg.netRefundValue ?? '0'),
    restockingFee: toApiString(agg.restockingFee ?? '0'),
    priceVariance: toApiString(agg.priceVariance ?? '0')
  };
}
export async function getPurchaseReturnDetails(id, context = {}) {
  const m = context.returnModels ?? defaults;
  const header = await m.PurchaseReturn.findById(id).lean();
  if (!header)
    throw new ApiError({
      code: 'PURCHASE_RETURN_NOT_FOUND',
      status: 404,
      messageAr: 'فاتورة المرتجع غير موجودة'
    });
  const items = await m.PurchaseReturnItem.find({ returnId: id }).sort({ _id: 1 }).lean();
  return {
    return: returnDto(header),
    items: items.map(returnItemDto),
    totals: {
      itemCount: items.length,
      totalInventoryValue: toApiString(
        items.reduce((sum, item) => add(sum, item.totalInventoryValue), '0')
      ),
      currency: header.currency
    },
    actors: {
      createdBy: header.createdBy ? String(header.createdBy) : null,
      returnedBy: header.returnedBy ? String(header.returnedBy) : null
    }
  };
}
export async function getPurchaseReturnPrintData(id, context = {}) {
  const data = await getPurchaseReturnDetails(id, context);
  return {
    documentType: 'PURCHASE_RETURN',
    number: data.return.returnNo,
    gatePassNo: `GP-${data.return.returnNo}`,
    status: data.return.status,
    supplier: data.return.supplier,
    vendorCreditNoteRef: data.return.vendorCreditNoteRef ?? null,
    rmaNumber: data.return.rmaNumber ?? null,
    settlementType: data.return.settlementType,
    refundMethod: data.return.refundMethod,
    restockingFee: data.return.restockingFee,
    netRefundValue: data.return.netRefundValue,
    notes: data.return.notes ?? '',
    dates: { returnDate: data.return.returnDate, createdAt: data.return.createdAt },
    items: data.items,
    totals: {
      ...data.totals,
      restockingFee: data.return.restockingFee,
      netRefundValue: data.return.netRefundValue,
      priceVariance: data.return.priceVariance
    },
    actors: data.actors,
    generatedAt: new Date().toISOString()
  };
}
