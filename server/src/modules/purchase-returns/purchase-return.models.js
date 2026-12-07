import mongoose from 'mongoose';
import { ApiError } from '../../platform/http/api-error.js';

export const RETURN_STATUSES = Object.freeze([
  'DRAFT',
  'PENDING_INSPECTION',
  'RETURNED',
  'VOIDED',
  'REJECTED'
]);

export const RETURN_SETTLEMENT_TYPES = Object.freeze([
  'DEBT_DEDUCTION',
  'CASH_REFUND',
  'NONE'
]);

export const RETURN_REASON_CODES = Object.freeze([
  'DAMAGED',
  'EXPIRED',
  'WRONG_ITEM',
  'OVER_DELIVERY',
  'QUALITY_DEFECT',
  'OTHER'
]);

// RET-C08: Structured Snapshot Sub-schemas
const materialSnapshotSchema = new mongoose.Schema(
  {
    id: { type: String },
    name: { type: String, required: true },
    code: { type: String }
  },
  { _id: false, strict: false }
);

const batchSnapshotSchema = new mongoose.Schema(
  {
    id: { type: String },
    batchNumber: { type: String },
    receivedOn: { type: String },
    expiryOn: { type: String, default: null }
  },
  { _id: false, strict: false }
);

const supplierSnapshotSchema = new mongoose.Schema(
  {
    id: { type: String },
    name: { type: String },
    phone: { type: String }
  },
  { _id: false, strict: false }
);

// RET-C07: Throw structured ApiError (409 Conflict) in immutable hooks
const throwImmutableError = () => {
  throw new ApiError({
    code: 'PURCHASE_RETURN_IMMUTABLE',
    status: 409,
    messageAr: 'PURCHASE_RETURN_IMMUTABLE: لا يمكن تعديل أو حذف مرتجع مشتريات معتمد'
  });
};

const immutableHooks = (schema) => {
  for (const hook of [
    'updateOne',
    'updateMany',
    'findOneAndUpdate',
    'deleteOne',
    'deleteMany',
    'findOneAndDelete'
  ])
    schema.pre(hook, throwImmutableError);
  schema.pre('save', function () {
    if (!this.isNew && !(this.isModified?.('status') && this.status === 'VOIDED')) {
      throwImmutableError();
    }
  });
};
const returnSchema = new mongoose.Schema(
  {
    returnNo: { type: String, required: true, unique: true },
    status: { type: String, enum: RETURN_STATUSES, default: 'RETURNED' },
    returnDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', default: null },
    supplierSnapshot: { type: supplierSnapshotSchema, default: null },
    deductFromSupplierBalance: { type: Boolean, default: true },
    settlementType: { type: String, enum: RETURN_SETTLEMENT_TYPES, default: 'DEBT_DEDUCTION' },
    refundMethod: {
      type: String,
      enum: ['CREDIT_NOTE', 'CASH', 'BANK_TRANSFER', 'INSTAPAY', 'WALLET'],
      default: 'CREDIT_NOTE'
    },
    currency: { type: String, default: 'EGP' },
    itemCount: { type: Number, required: true },
    totalInventoryValue: { type: mongoose.Schema.Types.Decimal128, required: true },
    totalReturnValue: { type: mongoose.Schema.Types.Decimal128 },
    restockingFee: {
      type: mongoose.Schema.Types.Decimal128,
      default: () => mongoose.Types.Decimal128.fromString('0')
    },
    netRefundValue: { type: mongoose.Schema.Types.Decimal128 },
    priceVariance: {
      type: mongoose.Schema.Types.Decimal128,
      default: () => mongoose.Types.Decimal128.fromString('0')
    },
    vendorCreditNoteRef: { type: String, trim: true, default: null },
    rmaNumber: { type: String, trim: true, default: null },
    isHighValueReturn: { type: Boolean, default: false },
    notes: String,
    createdAt: { type: Date, default: Date.now },
    createdBy: mongoose.Schema.Types.ObjectId,
    returnedAt: { type: Date, default: Date.now },
    returnedBy: mongoose.Schema.Types.ObjectId,
    voidedAt: { type: Date, default: null },
    voidedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
    voidReason: { type: String, default: null },
    voidMovementIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    operationRequestId: { type: mongoose.Schema.Types.ObjectId, unique: true, sparse: true }
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true }
);
// RET-C14 & RET-D05: Compound indexes for status, supplierId, and returnDate
returnSchema.index({ returnDate: -1, _id: -1 });
returnSchema.index({ status: 1, returnDate: -1 });
returnSchema.index({ status: 1, returnDate: -1, _id: -1 });
returnSchema.index({ supplierId: 1, returnDate: -1 });
returnSchema.index({ supplierId: 1, status: 1, returnDate: -1 });
const itemSchema = new mongoose.Schema(
  {
    returnId: { type: mongoose.Schema.Types.ObjectId, required: true },
    materialId: { type: mongoose.Schema.Types.ObjectId, required: true },
    batchId: { type: mongoose.Schema.Types.ObjectId, required: true },
    purchaseItemId: mongoose.Schema.Types.ObjectId,
    materialSnapshot: { type: materialSnapshotSchema, required: true },
    batchSnapshot: { type: batchSnapshotSchema, required: true },
    supplierSnapshot: { type: supplierSnapshotSchema, required: true },
    quantityLarge: { type: mongoose.Schema.Types.Decimal128, required: true },
    quantitySmall: { type: mongoose.Schema.Types.Decimal128, required: true },
    unitCostSnapshot: { type: mongoose.Schema.Types.Decimal128, required: true },
    totalInventoryValue: { type: mongoose.Schema.Types.Decimal128, required: true },
    priceVariance: {
      type: mongoose.Schema.Types.Decimal128,
      default: () => mongoose.Types.Decimal128.fromString('0')
    },
    reasonCode: { type: String, enum: RETURN_REASON_CODES, default: 'OTHER' },
    reason: { type: String, required: true },
    movementId: mongoose.Schema.Types.ObjectId,
    createdAt: { type: Date, default: Date.now },
    createdBy: mongoose.Schema.Types.ObjectId
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true }
);
itemSchema.index({ returnId: 1, batchId: 1 }, { unique: true });
itemSchema.index({ materialId: 1, createdAt: -1 });
itemSchema.index({ purchaseItemId: 1 });
itemSchema.index({ movementId: 1 }, { unique: true, sparse: true });
itemSchema.index({ 'supplierSnapshot.id': 1, createdAt: -1 });
immutableHooks(returnSchema);
immutableHooks(itemSchema);
export const PurchaseReturn =
  mongoose.models.PurchaseReturn ?? mongoose.model('PurchaseReturn', returnSchema);
export const PurchaseReturnItem =
  mongoose.models.PurchaseReturnItem ?? mongoose.model('PurchaseReturnItem', itemSchema);
