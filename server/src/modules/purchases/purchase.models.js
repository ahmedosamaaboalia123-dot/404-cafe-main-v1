import mongoose from 'mongoose';
const options = { timestamps: true, versionKey: 'version', optimisticConcurrency: true };
const ISO_DATE_REGEX = [/^\d{4}-\d{2}-\d{2}$/, 'صيغة التاريخ يجب أن تكون YYYY-MM-DD'];
const groupSchema = new mongoose.Schema(
  {
    groupNo: { type: String, required: true, unique: true },
    supplierInvoiceRef: { type: String, trim: true, default: null },
    invoiceDate: { type: String, required: true, match: ISO_DATE_REGEX },
    directSupplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', default: null },
    status: {
      type: String,
      enum: ['DRAFT', 'SPLIT', 'PARTIALLY_REGISTERED', 'REGISTERED'],
      default: 'DRAFT'
    },
    currency: { type: String, default: 'EGP' },
    itemCount: { type: Number, default: 0 },
    registeredCount: { type: Number, default: 0 },
    subtotal: { type: mongoose.Schema.Types.Decimal128, required: true },
    splitVersion: { type: Number, default: 0 },
    splitOutdated: { type: Boolean, default: false },
    createdBy: mongoose.Schema.Types.ObjectId,
    updatedBy: mongoose.Schema.Types.ObjectId,
    registeredAt: Date,
    registeredBy: mongoose.Schema.Types.ObjectId,
    archivedAt: { type: Date, default: null },
    archivedBy: mongoose.Schema.Types.ObjectId,
    deletedAt: Date,
    deletedBy: mongoose.Schema.Types.ObjectId,
    operationRequestId: { type: mongoose.Schema.Types.ObjectId }
  },
  options
);
groupSchema.index({ deletedAt: 1, status: 1, createdAt: -1, _id: -1 });
groupSchema.index({ deletedAt: 1, directSupplierId: 1, createdAt: -1 });
groupSchema.index({ archivedAt: 1 }, { sparse: true });
groupSchema.index({ directSupplierId: 1, supplierInvoiceRef: 1 }, { sparse: true });
groupSchema.index({ supplierInvoiceRef: 1 }, { sparse: true });
groupSchema.index(
  { operationRequestId: 1 },
  { unique: true, partialFilterExpression: { operationRequestId: { $type: 'objectId' } } }
);
groupSchema.index(
  { status: 1, createdAt: -1 },
  {
    name: 'partial_open_receipts',
    partialFilterExpression: {
      status: { $in: ['DRAFT', 'SPLIT', 'PARTIALLY_REGISTERED'] },
      deletedAt: null
    }
  }
);
const itemSchema = new mongoose.Schema(
  {
    groupId: { type: mongoose.Schema.Types.ObjectId, required: true },
    supplierInvoiceId: mongoose.Schema.Types.ObjectId,
    materialId: { type: mongoose.Schema.Types.ObjectId, required: true },
    materialSnapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    supplierId: { type: mongoose.Schema.Types.ObjectId, required: true },
    supplierSnapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    unitSnapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    lastBatchPriceSnapshot: { type: mongoose.Schema.Types.Decimal128, default: null },
    currency: { type: String, default: 'EGP' },
    quantityLarge: { type: mongoose.Schema.Types.Decimal128, required: true },
    quantitySmall: { type: mongoose.Schema.Types.Decimal128, required: true },
    largeUnitPrice: { type: mongoose.Schema.Types.Decimal128, required: true },
    lineTotal: { type: mongoose.Schema.Types.Decimal128, required: true },
    status: { type: String, enum: ['PENDING', 'REGISTERED'], default: 'PENDING' },
    batchId: mongoose.Schema.Types.ObjectId,
    movementId: mongoose.Schema.Types.ObjectId,
    receivedOn: { type: String, match: ISO_DATE_REGEX },
    expiryOn: { type: String, default: null, match: ISO_DATE_REGEX },
    registeredAt: Date,
    registeredBy: mongoose.Schema.Types.ObjectId,
    deletedAt: { type: Date, default: null },
    deletedBy: mongoose.Schema.Types.ObjectId
  },
  options
);
itemSchema.index({ groupId: 1, _id: 1 });
itemSchema.index({ groupId: 1, status: 1 });
itemSchema.index({ supplierInvoiceId: 1, status: 1 });
itemSchema.index({ batchId: 1 }, { unique: true, sparse: true });
itemSchema.index({ movementId: 1 }, { sparse: true });
const invoiceSchema = new mongoose.Schema(
  {
    groupId: { type: mongoose.Schema.Types.ObjectId, required: true },
    supplierId: { type: mongoose.Schema.Types.ObjectId, required: true },
    supplierSnapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    invoiceNo: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ['UNREGISTERED', 'PARTIALLY_REGISTERED', 'REGISTERED'],
      default: 'UNREGISTERED'
    },
    itemCount: { type: Number, required: true },
    registeredCount: { type: Number, default: 0 },
    subtotal: { type: mongoose.Schema.Types.Decimal128, required: true },
    paidAmount: {
      type: mongoose.Schema.Types.Decimal128,
      default: () => mongoose.Types.Decimal128.fromString('0')
    },
    paymentMethod: {
      type: String,
      enum: ['CREDIT', 'CASH', 'BANK_TRANSFER', 'INSTAPAY', 'WALLET'],
      default: 'CREDIT'
    },
    paymentStatus: {
      type: String,
      enum: ['UNPAID', 'PARTIALLY_PAID', 'PAID'],
      default: 'UNPAID'
    },
    currency: { type: String, default: 'EGP' },
    splitVersion: { type: Number, required: true },
    createdBy: mongoose.Schema.Types.ObjectId
  },
  options
);
invoiceSchema.index({ groupId: 1, supplierId: 1, splitVersion: 1 }, { unique: true });
invoiceSchema.index({ supplierId: 1, status: 1, createdAt: -1 });
invoiceSchema.index({ supplierId: 1, status: 1, subtotal: 1, createdAt: -1 });
invoiceSchema.index({ status: 1, createdAt: -1, _id: -1 });
export const PurchaseGroup =
  mongoose.models.PurchaseGroup ?? mongoose.model('PurchaseGroup', groupSchema);
export const PurchaseItem =
  mongoose.models.PurchaseItem ?? mongoose.model('PurchaseItem', itemSchema);
export const SupplierPurchaseInvoice =
  mongoose.models.SupplierPurchaseInvoice ??
  mongoose.model('SupplierPurchaseInvoice', invoiceSchema);
