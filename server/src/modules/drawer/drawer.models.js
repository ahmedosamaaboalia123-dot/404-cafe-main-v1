import mongoose from 'mongoose';

const money = { type: mongoose.Schema.Types.Decimal128, required: true };

const shiftSchema = new mongoose.Schema(
  {
    shiftNo: { type: String, unique: true, required: true },
    drawerKey: { type: String, default: 'CAFE_MAIN_DRAWER', required: true },
    locationId: { type: String, default: 'MAIN_BRANCH' },
    scopeType: { type: String, enum: ['POS', 'EMPLOYEE', 'BRANCH'], default: 'BRANCH' },
    scopeId: { type: mongoose.Schema.Types.ObjectId, required: true },
    status: { type: String, enum: ['OPEN', 'CLOSING', 'CLOSED'], default: 'OPEN' },
    currency: { type: String, enum: ['EGP'], default: 'EGP', required: true },
    openingBalance: money,
    totalCashIn: money,
    totalCashOut: money,
    netCashMovement: money,
    expectedClosingBalance: money,
    actualClosingBalance: mongoose.Schema.Types.Decimal128,
    closingVsOpeningDifference: mongoose.Schema.Types.Decimal128,
    reconciliationDifference: mongoose.Schema.Types.Decimal128,
    reconciliationStatus: {
      type: String,
      enum: ['PENDING', 'MATCHED', 'SHORTAGE', 'SURPLUS'],
      default: 'PENDING'
    },
    shortageAmount: mongoose.Schema.Types.Decimal128,
    surplusAmount: mongoose.Schema.Types.Decimal128,
    openingNotes: String,
    closingNotes: String,
    differenceReason: String,
    openedAt: { type: Date, default: Date.now },
    openedBy: mongoose.Schema.Types.ObjectId,
    closingAt: Date,
    closingBy: mongoose.Schema.Types.ObjectId,
    closedAt: Date,
    closedBy: mongoose.Schema.Types.ObjectId,
    nextOpenShiftWarningAt: Date,
    lastOpenShiftWarningAt: Date,
    openShiftWarningCount: { type: Number, default: 0, min: 0 },
    transactionCount: { type: Number, default: 0, min: [0, 'عدد الحركات لا يمكن أن يكون سالباً'] }
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true }
);

// Indexes for Shift
shiftSchema.index(
  { scopeType: 1, scopeId: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['OPEN', 'CLOSING'] } } }
);
shiftSchema.index({ status: 1, nextOpenShiftWarningAt: 1 });
shiftSchema.index({ status: 1, openedAt: -1 }); // DRW-D01
shiftSchema.index({ openedAt: -1 }); // DRW-D01
shiftSchema.index({ drawerKey: 1, status: 1 }); // DRW-D13
shiftSchema.index(
  { drawerKey: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['OPEN', 'CLOSING'] } } }
); // DRW-D12 Single Active Cafe Drawer

// Deletion Shield Middleware (DRW-D22)
shiftSchema.pre(['deleteOne', 'deleteMany', 'findOneAndDelete'], async function () {
  const filter = typeof this.getFilter === 'function' ? this.getFilter() : { _id: this._id };
  const shiftId = filter?._id || filter?.id || this?._id;
  const TxModel = mongoose.models.CashDrawerTransaction;
  if (!TxModel) return;

  if (shiftId) {
    const txCount = await TxModel.countDocuments({ shiftId });
    if (txCount > 0) {
      throw new Error('RESTRICT_DELETE: لا يمكن حذف وردية درج تحتوي على حركات مالية مسجلة تاريخياً');
    }
  } else if (this.model && typeof this.model.find === 'function') {
    const matchingShifts = await this.model.find(filter, { _id: 1 }).lean();
    const ids = matchingShifts.map((s) => s._id);
    if (ids.length > 0) {
      const txCount = await TxModel.countDocuments({ shiftId: { $in: ids } });
      if (txCount > 0) {
        throw new Error('RESTRICT_DELETE: لا يمكن حذف وردية درج تحتوي على حركات مالية مسجلة تاريخياً');
      }
    }
  }
});

shiftSchema.pre('deleteOne', { document: true, query: false }, async function () {
  const TxModel = mongoose.models.CashDrawerTransaction;
  if (!TxModel || !this._id) return;
  const txCount = await TxModel.countDocuments({ shiftId: this._id });
  if (txCount > 0) {
    throw new Error('RESTRICT_DELETE: لا يمكن حذف وردية درج تحتوي على حركات مالية مسجلة تاريخياً');
  }
});

const txSchema = new mongoose.Schema(
  {
    shiftId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    sequenceNo: { type: Number, required: true, immutable: true, min: [1, 'رقم التسلسل يجب أن يكون 1 أو أكثر'] },
    direction: { type: String, enum: ['IN', 'OUT'], required: true, immutable: true },
    amount: { ...money, immutable: true },
    currency: { type: String, enum: ['EGP'], default: 'EGP', required: true, immutable: true },
    paymentMethod: {
      type: String,
      enum: ['CASH', 'CARD', 'INSTAPAY', 'WALLET'],
      default: 'CASH',
      required: true,
      immutable: true
    },
    reason: { type: String, trim: true, maxlength: 500, default: null, immutable: true },
    balanceBefore: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      immutable: true
    },
    balanceAfter: {
      ...money,
      immutable: true
    },
    sourceType: { type: String, required: true, immutable: true },
    sourceId: { type: String, required: true, immutable: true },
    accountingClass: { type: String, required: true, immutable: true },
    description: { type: String, required: true, immutable: true },
    recordedAt: { type: Date, default: Date.now, immutable: true },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, immutable: true },
    operationRequestId: { type: mongoose.Schema.Types.Mixed, immutable: true },
    snapshots: {
      type: mongoose.Schema.Types.Mixed,
      immutable: true,
      validate: {
        validator: function (v) {
          if (!v) return true;
          if (typeof v !== 'object') return false;
          try {
            const str = JSON.stringify(v);
            return str.length <= 16384; // DRW-D10: 16 KB max snapshot size to prevent BSON bloat
          } catch {
            return false;
          }
        },
        message: 'BSON_SNAPSHOT_BLOAT: حجم لقطة الحركة يتجاوز الحد الأقصى المسموح به (16KB)'
      }
    }
  },
  { timestamps: false, versionKey: false }
);

// DRW-D07: Financial Ledger Immutability Guard
txSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'findByIdAndUpdate'], function () {
  throw new Error('IMMUTABLE_FINANCIAL_LEDGER: لا يمكن تعديل قيود دفتر الحركات المالية نهائياً - ADR-02');
});

// Indexes for Transactions
txSchema.index({ shiftId: 1, sequenceNo: 1 }, { unique: true });
txSchema.index({ sourceType: 1, sourceId: 1 }, { unique: true });
txSchema.index({ shiftId: 1, direction: 1, amount: 1 }); // DRW-D02 Covered aggregation for closeShift
txSchema.index({ shiftId: 1, direction: 1, paymentMethod: 1, amount: 1 }); // DRW-D02 Covered aggregation with paymentMethod
txSchema.index({ shiftId: 1, sourceType: 1, direction: 1, amount: 1 }); // DRW-D14 Covered aggregation for KPIs
txSchema.index({ shiftId: 1, direction: 1, paymentMethod: 1, sequenceNo: -1 }); // DRW-D03
txSchema.index({ shiftId: 1, sourceType: 1, sequenceNo: -1 }); // DRW-C07 Fast filtering by sourceType
txSchema.index({ shiftId: 1, accountingClass: 1, sequenceNo: -1 }); // DRW-C07 Fast filtering by accountingClass
txSchema.index({ shiftId: 1, sequenceNo: -1 }); // DRW-C07 Fast reverse pagination
txSchema.index({ shiftId: 1, paymentMethod: 1, recordedAt: -1 }); // DRW-D03 Fast payment method filtering
txSchema.index({ shiftId: 1, recordedAt: -1 }); // DRW-D03
txSchema.index({ recordedBy: 1, recordedAt: -1 }); // DRW-D16 Cashier Audit Index

const alertSchema = new mongoose.Schema(
  {
    shiftId: { type: mongoose.Schema.Types.ObjectId, required: true },
    shiftNoSnapshot: String,
    thresholdHours: { type: Number, required: true },
    openedAtSnapshot: Date,
    generatedAt: { type: Date, default: Date.now },
    openDurationSeconds: Number,
    expectedBalanceSnapshot: mongoose.Schema.Types.Decimal128,
    currency: { type: String, enum: ['EGP'], default: 'EGP' },
    openedBy: mongoose.Schema.Types.ObjectId,
    recipientIds: [mongoose.Schema.Types.ObjectId],
    notificationStatus: {
      type: String,
      enum: ['PENDING', 'PUBLISHED', 'PARTIAL', 'FAILED'],
      default: 'PENDING'
    },
    outboxEventId: mongoose.Schema.Types.ObjectId,
    missedThresholdGroupId: String
  },
  { timestamps: true, versionKey: false }
);

alertSchema.index({ shiftId: 1, thresholdHours: 1 }, { unique: true });
alertSchema.index({ generatedAt: -1 });
alertSchema.index({ generatedAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 }); // DRW-D19 TTL index

export const CashDrawerShift =
  mongoose.models.CashDrawerShift ?? mongoose.model('CashDrawerShift', shiftSchema);
export const CashDrawerTransaction =
  mongoose.models.CashDrawerTransaction ?? mongoose.model('CashDrawerTransaction', txSchema);
export const DrawerShiftAlert =
  mongoose.models.DrawerShiftAlert ?? mongoose.model('DrawerShiftAlert', alertSchema);
