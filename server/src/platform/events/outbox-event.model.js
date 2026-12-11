import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    aggregateType: { type: String, required: true },
    aggregateId: { type: String, required: true },
    eventType: { type: String, required: true },
    sequence: { type: Number, required: true },
    auditEventId: { type: mongoose.Schema.Types.ObjectId, ref: 'AuditEvent' },
    payloadSafe: { type: mongoose.Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: ['PENDING', 'PROCESSING', 'PUBLISHED', 'DEAD'],
      default: 'PENDING'
    },
    priority: { type: Number, default: 0 },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    leaseOwner: String,
    leaseUntil: Date,
    fencingToken: { type: Number, default: 0 },
    busDeliveredAt: Date,
    realtimeDeliveredAt: Date,
    publishedAt: Date,
    lastErrorSafe: mongoose.Schema.Types.Mixed
  },
  { timestamps: true, versionKey: false }
);
schema.index({ aggregateType: 1, aggregateId: 1, sequence: 1 }, { unique: true });
schema.index({ status: 1, priority: -1, nextAttemptAt: 1, leaseUntil: 1 });
schema.index({ aggregateType: 1, aggregateId: 1, createdAt: 1, _id: 1 });
schema.index({ aggregateType: 1, createdAt: 1, _id: 1 });
schema.index({ 'payloadSafe.orderId': 1, createdAt: 1, _id: 1 });
schema.index({ 'payloadSafe.tableNumber': 1, createdAt: 1, _id: 1 });
// Only unfinished events are needed to find the head of each aggregate queue.
schema.index({ aggregateType: 1, aggregateId: 1, sequence: 1, status: 1 }, {
  name: 'idx_outbox_unfinished_aggregate_sequence',
  partialFilterExpression: { status: { $in: ['PENDING', 'PROCESSING'] } }
});
// PRP-D12: 7-day TTL index on published outbox events to keep table sleek and accelerate batch polling
schema.index(
  { publishedAt: 1 },
  {
    name: 'idx_outbox_published_ttl',
    expireAfterSeconds: 604800,
    partialFilterExpression: { status: 'PUBLISHED' }
  }
);

export const OutboxEvent = mongoose.models.OutboxEvent ?? mongoose.model('OutboxEvent', schema);
