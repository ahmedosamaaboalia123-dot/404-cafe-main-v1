import mongoose from 'mongoose';

const guestSessionSchema = new mongoose.Schema(
  {
    guestSessionNumber: { type: String, required: true, unique: true },
    tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', required: true, index: true },
    tableNumber: { type: Number, required: true, min: 1 },
    tokenHash: { type: String, required: true, unique: true, select: false },
    qrVersion: { type: Number, required: true },
    status: {
      type: String,
      enum: ['ACTIVE', 'CLOSED', 'EXPIRED', 'REVOKED'],
      required: true,
      default: 'ACTIVE'
    },
    expiresAt: { type: Date, required: true },
    lastSeenAt: Date,
    closedAt: Date,
    operationRequestId: { type: mongoose.Schema.Types.ObjectId, ref: 'OperationRequest' }
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true }
);
guestSessionSchema.index({ status: 1, expiresAt: 1 });
guestSessionSchema.index({ tokenHash: 1, status: 1, expiresAt: 1 });
guestSessionSchema.index(
  { expiresAt: 1 },
  {
    expireAfterSeconds: 86400,
    partialFilterExpression: { status: { $in: ['EXPIRED', 'REVOKED', 'CLOSED'] } }
  }
);
guestSessionSchema.index({ operationRequestId: 1 }, { unique: true, sparse: true });

const proposalItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    productSizeId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductSize' },
    addonIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'ProductAddon' }],
    productName: String,
    typeName: String,
    sizeName: String,
    unitSellingPrice: mongoose.Schema.Types.Decimal128,
    quantity: Number,
    lineSubtotal: mongoose.Schema.Types.Decimal128,
    notes: String
  },
  { _id: false }
);

const proposalSchema = new mongoose.Schema(
  {
    proposalNumber: { type: String, required: true, unique: true },
    guestSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'TableGuestSession', required: true },
    tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', required: true },
    tableNumber: { type: Number, required: true, min: 1 },
    tableSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'TableSession' },
    items: [proposalItemSchema],
    subtotal: mongoose.Schema.Types.Decimal128,
    status: {
      type: String,
      enum: [
        'WAITING_WAITER',
        'UNDER_REVIEW',
        'NEEDS_CHANGES',
        'CONFIRMED',
        'REJECTED',
        'CANCELLED',
        'EXPIRED'
      ],
      required: true,
      default: 'WAITING_WAITER'
    },
    reviewNote: String,
    confirmedOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    eventSequence: { type: Number, required: true, default: 0 },
    operationRequestId: { type: mongoose.Schema.Types.ObjectId, ref: 'OperationRequest' }
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true }
);
proposalSchema.index({ guestSessionId: 1, status: 1, createdAt: -1 });
proposalSchema.index({ tableId: 1, status: 1, createdAt: -1, _id: -1 });
proposalSchema.index({ tableNumber: 1, status: 1, createdAt: -1, _id: -1 });
proposalSchema.index({ status: 1, tableNumber: 1, createdAt: -1, _id: -1 });
proposalSchema.index({ status: 1, createdAt: -1 });
proposalSchema.index({ status: 1, createdAt: 1 });
proposalSchema.index({ confirmedOrderId: 1 }, { sparse: true });
proposalSchema.index({ tableSessionId: 1 }, { sparse: true });
proposalSchema.index({ operationRequestId: 1 }, { unique: true, sparse: true });

export const TableGuestSession =
  mongoose.models.TableGuestSession ?? mongoose.model('TableGuestSession', guestSessionSchema);
export const TableOrderProposal =
  mongoose.models.TableOrderProposal ?? mongoose.model('TableOrderProposal', proposalSchema);
