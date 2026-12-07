import mongoose from 'mongoose';

const supplierSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    normalizedName: { type: String, required: true },
    contactPerson: { type: String, required: true, trim: true },
    phone: { type: String, required: true },
    phoneNormalized: { type: String, required: true },
    city: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ['ACTIVE', 'ARCHIVED'],
      default: 'ACTIVE'
    },
    isArchived: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true }
);

supplierSchema.index({ createdAt: -1, _id: -1 });
supplierSchema.index({ status: 1, createdAt: -1, _id: -1 });
supplierSchema.index({ city: 1, createdAt: -1, _id: -1 });
supplierSchema.index({ phoneNormalized: 1 });
supplierSchema.index({ normalizedName: 1 });
supplierSchema.index({ name: 1 });
supplierSchema.index({ contactPerson: 1 });
supplierSchema.index({ city: 1 });

const accountSchema = new mongoose.Schema(
  {
    supplierId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Supplier',
      required: true,
      unique: true
    },
    currency: { type: String, required: true, default: 'EGP' },
    debtLedgerBalance: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: () => mongoose.Types.Decimal128.fromString('0')
    },
    receivableLedgerBalance: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: () => mongoose.Types.Decimal128.fromString('0')
    },
    debtBalance: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: () => mongoose.Types.Decimal128.fromString('0')
    },
    receivableBalance: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: () => mongoose.Types.Decimal128.fromString('0')
    }
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true }
);

accountSchema.index({ debtBalance: 1, receivableBalance: 1 });

const entrySchema = new mongoose.Schema(
  {
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true },
    sequenceNo: { type: Number, required: true },
    kind: {
      type: String,
      enum: ['DEBT', 'RECEIVABLE', 'DEBT_PAYMENT', 'RECEIVABLE_COLLECTION'],
      required: true
    },
    amount: { type: mongoose.Schema.Types.Decimal128, required: true },
    occurredOn: { type: String, required: true },
    recordedAt: { type: Date, default: Date.now },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    notes: String,
    updatedAt: Date,
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    debtBalanceAfter: { type: mongoose.Schema.Types.Decimal128, required: true },
    receivableBalanceAfter: { type: mongoose.Schema.Types.Decimal128, required: true },
    paymentMethod: {
      type: String,
      enum: [
        'CASH',
        'BANK_TRANSFER',
        'VODAFONE_CASH',
        'INSTAPAY',
        'CHECK',
        'CREDIT_NOTE',
        'WALLET',
        'OTHER'
      ],
      default: 'CASH',
      index: true
    },
    referenceNo: String,
    origin: {
      type: String,
      enum: [
        'MANUAL',
        'PURCHASE_INVOICE',
        'PURCHASE_RETURN',
        'PURCHASE_RETURN_VOID',
        'OPENING_BALANCE',
        'SYSTEM_ADJUSTMENT',
        'DRAWER',
        'RETURN_INVOICE'
      ],
      default: 'MANUAL',
      index: true
    },
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierPurchaseInvoice' },
    invoiceNo: String,
    operationRequestId: mongoose.Schema.Types.ObjectId,
    drawerTransactionId: { type: mongoose.Schema.Types.ObjectId, ref: 'CashDrawerTransaction' }
  },
  { timestamps: false, versionKey: false }
);

entrySchema.index({ supplierId: 1, sequenceNo: 1 }, { unique: true });
entrySchema.index({ operationRequestId: 1 }, { unique: true, sparse: true });
entrySchema.index({ supplierId: 1, occurredOn: -1, _id: -1 });
entrySchema.index({ supplierId: 1, occurredOn: -1, sequenceNo: -1, _id: -1 });
entrySchema.index({ recordedBy: 1, recordedAt: -1 });

// ISSUE-44: Materialized Aggregate Singleton Schema for O(1) Global Metrics
const globalMetricsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: 'GLOBAL_SUPPLIER_METRICS' },
    totalSuppliers: { type: Number, default: 0 },
    totalDebt: {
      type: mongoose.Schema.Types.Decimal128,
      default: () => mongoose.Types.Decimal128.fromString('0')
    },
    totalReceivable: {
      type: mongoose.Schema.Types.Decimal128,
      default: () => mongoose.Types.Decimal128.fromString('0')
    },
    lastUpdatedAt: { type: Date, default: Date.now }
  },
  { timestamps: false, versionKey: false }
);

export const Supplier = mongoose.models.Supplier ?? mongoose.model('Supplier', supplierSchema);
export const SupplierAccount =
  mongoose.models.SupplierAccount ?? mongoose.model('SupplierAccount', accountSchema);
export const SupplierAccountEntry =
  mongoose.models.SupplierAccountEntry ?? mongoose.model('SupplierAccountEntry', entrySchema);
export const SupplierGlobalMetrics =
  mongoose.models.SupplierGlobalMetrics ?? mongoose.model('SupplierGlobalMetrics', globalMetricsSchema);
