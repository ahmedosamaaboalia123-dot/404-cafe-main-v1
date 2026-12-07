import mongoose from 'mongoose';

const tableSchema = new mongoose.Schema(
  {
    tableNumber: { type: Number, required: true, unique: true, min: 1 },
    capacity: { type: Number, required: true, default: 4, min: 1 },
    section: {
      type: String,
      enum: ['MAIN', 'TERRACE', 'FAMILY', 'VIP'],
      default: 'MAIN'
    },
    locationZone: { type: String, default: 'MAIN' },
    isReserved: { type: Boolean, required: true, default: false },
    reservedFor: String,
    reservedUntil: Date,
    reservationNotes: String,
    reservationDetails: {
      customerName: String,
      customerPhone: String,
      guestCount: Number,
      reservedAt: Date,
      notes: String
    },
    outOfService: { type: Boolean, required: true, default: false },
    outOfServiceReason: String,
    currentQrSecretHash: { type: String, select: false },
    qrVersion: { type: Number, required: true, default: 0 },
    operationRequestId: { type: mongoose.Schema.Types.ObjectId, ref: 'OperationRequest' }
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true }
);
tableSchema.index({ isReserved: 1, tableNumber: 1 }, { name: 'idx_tables_reserved_partial', partialFilterExpression: { isReserved: true } });
tableSchema.index({ operationRequestId: 1 }, { unique: true, sparse: true });

const sessionSchema = new mongoose.Schema(
  {
    sessionNumber: { type: String, required: true, unique: true },
    tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', required: true },
    tableNumber: { type: Number, required: true, min: 1 },
    guestCount: { type: Number, required: true, default: 1, min: 1 },
    actualGuestCount: { type: Number, min: 1 },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
    customerPhone: String,
    transferredFromTableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table' },
    transferredAt: Date,
    transferHistory: [
      {
        fromTableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table' },
        toTableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table' },
        transferredAt: { type: Date, default: Date.now },
        reason: String
      }
    ],
    status: {
      type: String,
      enum: ['OPEN', 'CLOSING', 'CLOSED', 'CANCELLED'],
      required: true,
      default: 'OPEN'
    },
    activeOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    eventSequence: { type: Number, required: true, default: 0 },
    openedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    openedAt: { type: Date, required: true, default: Date.now },
    closedAt: Date,
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    cancelReason: String,
    turnoverDurationMinutes: Number,
    operationRequestId: { type: mongoose.Schema.Types.ObjectId, ref: 'OperationRequest' }
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true }
);
sessionSchema.index(
  { tableId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['OPEN', 'CLOSING'] } }
  }
);
sessionSchema.index({ status: 1, openedAt: -1, _id: -1 });
sessionSchema.index({ tableId: 1, closedAt: -1, status: 1 });
sessionSchema.index({ tableNumber: 1, closedAt: -1 });
sessionSchema.index({ activeOrderId: 1, status: 1 }, { sparse: true });
sessionSchema.index({ status: 1, updatedAt: 1 });
sessionSchema.index({ operationRequestId: 1 }, { unique: true, sparse: true });

export const Table = mongoose.models.Table ?? mongoose.model('Table', tableSchema);
export const TableSession =
  mongoose.models.TableSession ?? mongoose.model('TableSession', sessionSchema);
