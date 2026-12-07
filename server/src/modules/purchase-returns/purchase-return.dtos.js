import { toApiString } from '../../platform/database/decimal.js';

export const returnDto = (v) => ({
  id: String(v._id),
  returnNo: v.returnNo,
  status: v.status,
  returnDate: v.returnDate,
  supplierId: v.supplierId
    ? String(v.supplierId)
    : v.supplierSnapshot?.id
      ? String(v.supplierSnapshot.id)
      : null,
  supplier: v.supplierSnapshot ?? null,
  deductFromSupplierBalance: v.deductFromSupplierBalance ?? (v.settlementType ?? 'DEBT_DEDUCTION') === 'DEBT_DEDUCTION',
  settlementType: v.settlementType ?? 'DEBT_DEDUCTION',
  refundMethod: v.refundMethod ?? 'CREDIT_NOTE',
  currency: v.currency,
  itemCount: v.itemCount,
  totalInventoryValue: toApiString(v.totalInventoryValue),
  totalReturnValue: v.totalReturnValue
    ? toApiString(v.totalReturnValue)
    : v.netRefundValue
      ? toApiString(v.netRefundValue)
      : toApiString(v.totalInventoryValue),
  restockingFee: v.restockingFee ? toApiString(v.restockingFee) : '0',
  netRefundValue: v.netRefundValue
    ? toApiString(v.netRefundValue)
    : toApiString(v.totalInventoryValue),
  priceVariance: v.priceVariance ? toApiString(v.priceVariance) : '0',
  vendorCreditNoteRef: v.vendorCreditNoteRef ?? null,
  rmaNumber: v.rmaNumber ?? null,
  isHighValueReturn: Boolean(v.isHighValueReturn),
  notes: v.notes ?? '',
  voidedAt: v.voidedAt ?? null,
  voidedBy: v.voidedBy ? String(v.voidedBy) : null,
  voidReason: v.voidReason ?? null,
  voidMovementIds: Array.isArray(v.voidMovementIds) ? v.voidMovementIds.map(String) : [],
  version: v.version ?? 0,
  createdAt: v.createdAt,
  updatedAt: v.updatedAt ?? v.createdAt ?? null,
  createdBy: v.createdBy ? String(v.createdBy) : null
});

export const returnItemDto = (v) => ({
  id: String(v._id),
  returnId: String(v.returnId),
  material: v.materialSnapshot,
  batch: v.batchSnapshot,
  supplier: v.supplierSnapshot,
  quantityLarge: toApiString(v.quantityLarge),
  quantitySmall: toApiString(v.quantitySmall),
  unitCost: toApiString(v.unitCostSnapshot),
  totalValue: toApiString(v.totalInventoryValue),
  priceVariance: v.priceVariance ? toApiString(v.priceVariance) : '0',
  reasonCode: v.reasonCode ?? 'OTHER',
  reason: v.reason,
  movementId: v.movementId ? String(v.movementId) : null,
  version: v.version ?? 0
});

export const returnMovementDto = (m) => ({
  id: String(m._id),
  sequenceNo: m.sequenceNo,
  materialId: String(m.materialId),
  batchId: m.batchId ? String(m.batchId) : null,
  kind: m.kind,
  quantitySmall: toApiString(m.quantitySmall),
  inventoryValue: toApiString(m.inventoryValue),
  quantityAfterSmall: toApiString(m.quantityAfterSmall),
  inventoryValueAfter: toApiString(m.inventoryValueAfter),
  occurredOn: m.occurredOn,
  recordedAt: m.recordedAt,
  recordedBy: m.recordedBy ? String(m.recordedBy) : null,
  reason: m.reason ?? '',
  sourceType: m.sourceType,
  sourceId: m.sourceId
});
