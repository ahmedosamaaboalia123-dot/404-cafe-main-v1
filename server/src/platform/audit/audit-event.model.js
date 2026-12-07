import mongoose from 'mongoose';

// AUD-F06: Immutable Actor Snapshot Schema to preserve historical actor identity
const actorSchema = new mongoose.Schema(
  {
    id: { type: mongoose.Schema.Types.Mixed, required: true },
    type: {
      type: String,
      enum: ['EMPLOYEE', 'CUSTOMER', 'GUEST', 'SYSTEM', 'ANONYMOUS'],
      default: 'EMPLOYEE'
    },
    name: { type: String, required: true, trim: true },
    roleName: { type: String, default: null, trim: true },
    employeeCode: { type: String, default: null, trim: true }
  },
  { _id: false }
);

const schema = new mongoose.Schema(
  {
    eventNo: { type: Number, required: true, unique: true },
    eventType: { type: String, required: true },
    category: { type: String, required: true },
    module: { type: String, required: true },
    pageKey: String,
    action: { type: String, required: true },
    actor: { type: actorSchema, required: true }, // AUD-F06: Strict actor snapshot
    subject: mongoose.Schema.Types.Mixed,
    entity: { type: mongoose.Schema.Types.Mixed, required: true },
    relatedEntities: [mongoose.Schema.Types.Mixed],
    statusBefore: String,
    statusAfter: String,
    changesSafe: mongoose.Schema.Types.Mixed,
    financialContext: mongoose.Schema.Types.Mixed,
    inventoryContext: mongoose.Schema.Types.Mixed,
    reason: String,
    result: { type: String, required: true },
    severity: { type: String, required: true },
    errorSafe: mongoose.Schema.Types.Mixed,
    requestId: String,
    correlationId: String,
    causationId: String,
    idempotencyKeyHash: String,
    sessionId: String,
    deviceId: String,
    ip: String,
    userAgent: String,
    route: String,
    method: String,
    responseStatus: Number,
    durationMs: Number,
    source: String,
    businessDate: String,
    metadataSafe: mongoose.Schema.Types.Mixed,
    occurredAt: { type: Date, required: true, default: Date.now },
    schemaVersion: { type: Number, required: true, default: 1 }
  },
  { timestamps: true, versionKey: false }
);

// AUD-F16: Strict Immutability Guard (Append-Only Ledger)
const rejectMutation = function (next) {
  const error = new Error('AuditEvent is strictly immutable. Updates and deletions are forbidden.');
  error.statusCode = 403;
  if (typeof next === 'function') return next(error);
  throw error;
};

schema.pre('updateOne', rejectMutation);
schema.pre('updateMany', rejectMutation);
schema.pre('findOneAndUpdate', rejectMutation);
schema.pre('findByIdAndUpdate', rejectMutation);
schema.pre('replaceOne', rejectMutation);
schema.pre('findOneAndReplace', rejectMutation);
schema.pre('deleteOne', rejectMutation);
schema.pre('deleteMany', rejectMutation);
schema.pre('findOneAndDelete', rejectMutation);
schema.pre('findByIdAndDelete', rejectMutation);

// AUD-C09 & AUD-D01: Compound Indexes for Sub-15ms Logarithmic Querying O(log N)
schema.index({ occurredAt: -1, _id: -1 });
schema.index({ module: 1, occurredAt: -1, _id: -1 });
schema.index({ 'actor.id': 1, occurredAt: -1, _id: -1 });
schema.index({ 'metadataSafe.orderNo': 1, occurredAt: -1 });
schema.index({ eventType: 1, occurredAt: -1, _id: -1 });
schema.index({ module: 1, result: 1, occurredAt: -1 });
schema.index({ severity: 1, occurredAt: -1 });
schema.index({ result: 1, occurredAt: -1 });
schema.index({ 'entity.type': 1, 'entity.id': 1, occurredAt: -1 });
schema.index({ requestId: 1 });
schema.index({ correlationId: 1 });

export const AuditEvent = mongoose.models.AuditEvent ?? mongoose.model('AuditEvent', schema);
