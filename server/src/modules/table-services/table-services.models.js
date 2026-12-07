import mongoose from 'mongoose';
import { SERVICE_TYPES } from './table-services.constants.js';

// Immutable copy of what the guest actually sent, so the admin services screen
// can show the order itself (items/qty/total) without joining the proposal.
const orderItemSnapshotSchema = new mongoose.Schema(
  {
    productName: { type: String, required: true },
    sizeName: String,
    quantity: { type: Number, required: true, min: 1 },
    lineSubtotal: { type: String, required: true },
    notes: String
  },
  { _id: false }
);

const orderSnapshotSchema = new mongoose.Schema(
  {
    proposalNumber: { type: String, required: true },
    orderNumber: String,
    lineCount: { type: Number, required: true, min: 0 },
    quantityCount: { type: Number, required: true, min: 0 },
    subtotal: { type: String, required: true },
    items: { type: [orderItemSnapshotSchema], default: [] }
  },
  { _id: false }
);

const requestSchema = new mongoose.Schema(
  {
    serviceRequestNumber: { type: String, required: true, unique: true },
    tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', required: true },
    tableNumberSnapshot: { type: Number, required: true, min: 1 },
    tableSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'TableSession' },
    guestSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'TableGuestSession' },
    proposalId: { type: mongoose.Schema.Types.ObjectId, ref: 'TableOrderProposal' },
    orderSnapshot: orderSnapshotSchema,
    purpose: {
      type: String,
      enum: ['GENERAL', 'ORDER_REVIEW'],
      required: true,
      default: 'GENERAL'
    },
    requestOwnerKey: { type: String, required: true },
    type: {
      type: String,
      enum: SERVICE_TYPES,
      required: true
    },
    details: String,
    problemCategory: String,
    requestedQuantity: Number,
    priority: {
      type: String,
      enum: ['NORMAL', 'HIGH'],
      required: true,
      default: 'NORMAL'
    },
    status: {
      type: String,
      enum: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED'],
      required: true,
      default: 'OPEN'
    },
    source: {
      type: String,
      enum: ['GUEST', 'ADMIN', 'SYSTEM'],
      required: true,
      default: 'GUEST'
    },
    requestedAt: { type: Date, required: true, default: Date.now },
    acknowledgedAt: Date,
    acknowledgedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    handledAt: Date,
    handledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    resolutionNote: String,
    resultCode: String,
    cancelledAt: Date,
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    cancelReason: String,
    repeatCount: { type: Number, default: 0 },
    lastRepeatedAt: Date,
    responseDurationSeconds: Number,
    operationRequestId: { type: mongoose.Schema.Types.ObjectId, ref: 'OperationRequest' }
  },
  { timestamps: true, versionKey: 'version', optimisticConcurrency: true }
);
requestSchema.index(
  { requestOwnerKey: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'] } }
  }
);
requestSchema.index({ tableNumberSnapshot: 1, status: 1 });
requestSchema.index({ status: 1, priority: 1, requestedAt: 1, _id: 1 });
requestSchema.index({ status: 1, tableNumberSnapshot: 1, type: 1, requestedAt: 1, _id: 1 });
requestSchema.index({ status: 1, priority: 1, tableNumberSnapshot: 1 });
requestSchema.index({ tableId: 1, status: 1, requestedAt: -1, _id: -1 });
requestSchema.index({ status: 1, createdAt: -1 });
requestSchema.index({ tableId: 1, status: 1, createdAt: -1 });
requestSchema.index({ status: 1, requestedAt: 1, handledAt: 1, responseDurationSeconds: 1 });
requestSchema.index({ status: 1, handledAt: 1, responseDurationSeconds: 1 });
requestSchema.index({ proposalId: 1 }, { sparse: true });
requestSchema.index({ tableSessionId: 1 }, { sparse: true });
requestSchema.index({ tableSessionId: 1, status: 1 }, { sparse: true });
requestSchema.index({ proposalId: 1, status: 1 }, { sparse: true });
requestSchema.index({ operationRequestId: 1 }, { unique: true, sparse: true });

const eventSchema = new mongoose.Schema(
  {
    serviceRequestId: { type: mongoose.Schema.Types.ObjectId, ref: 'TableServiceRequest', required: true, index: true },
    fromStatus: String,
    toStatus: { type: String, required: true },
    actorType: String,
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    note: String
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);
eventSchema.index({ serviceRequestId: 1, createdAt: 1 });
eventSchema.index({ createdAt: -1 });
// TSV-D20: 90-day TTL index on historical status events to prevent unbounded growth
eventSchema.index(
  { createdAt: 1 },
  { name: 'idx_service_status_event_ttl', expireAfterSeconds: 7776000 }
);
for (const hook of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete'
])
  eventSchema.pre(hook, () => {
    throw new Error('TABLE_SERVICE_EVENT_IMMUTABLE');
  });
eventSchema.pre('save', function preventMutation() {
  if (!this.isNew) throw new Error('TABLE_SERVICE_EVENT_IMMUTABLE');
});

export const TableServiceRequest =
  mongoose.models.TableServiceRequest ?? mongoose.model('TableServiceRequest', requestSchema);
export const TableServiceStatusEvent =
  mongoose.models.TableServiceStatusEvent ?? mongoose.model('TableServiceStatusEvent', eventSchema);
