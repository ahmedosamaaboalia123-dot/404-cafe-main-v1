import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    actorId: { type: String, required: true },
    scope: { type: String, required: true },
    key: { type: String, required: true },
    requestHash: { type: String, required: true },
    coordinationSlot: { type: String, default: null },
    coordinationOpen: { type: Boolean, default: false },
    acknowledgedAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ['PROCESSING', 'COMPLETED', 'FAILED', 'UNKNOWN_OUTCOME'],
      required: true
    },
    leaseOwner: { type: String, default: null },
    fencingToken: { type: Number, default: 1, min: 1 },
    attemptCount: { type: Number, default: 1, min: 1 },
    lastProgressAt: { type: Date, default: Date.now },
    responseStatus: Number,
    responsePayload: mongoose.Schema.Types.Mixed,
    responsePayloadCompacted: { type: Boolean, default: false },
    replayExpiresAt: { type: Date, default: null },
    permanentDeduplication: { type: Boolean, default: true },
    resourceRefs: { type: mongoose.Schema.Types.Mixed, default: null },
    errorSnapshot: mongoose.Schema.Types.Mixed,
    failureProof: { type: String, enum: ['NOT_STARTED', 'TRANSACTION_ABORTED'], default: null },
    leaseUntil: { type: Date, required: true },
    completedAt: Date,
    failedAt: Date,
    unknownOutcomeAt: Date,
    // Legacy partial TTL compatibility. New operation identities never expire.
    expiresAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);

schema.index({ actorId: 1, scope: 1, key: 1 }, { unique: true });
schema.index({ actorId: 1, scope: 1, coordinationSlot: 1 }, {
  name: 'idx_operation_shared_open_slot',
  unique: true,
  partialFilterExpression: { coordinationOpen: true }
});
schema.index({ status: 1, leaseUntil: 1 });
schema.index({ status: 1, replayExpiresAt: 1 });
schema.index(
  { expiresAt: 1 },
  {
    name: 'idx_operation_terminal_ttl',
    expireAfterSeconds: 0,
    partialFilterExpression: {
      status: { $in: ['COMPLETED', 'FAILED'] },
      permanentDeduplication: false,
      expiresAt: { $type: 'date' }
    }
  }
);

export const OperationRequest =
  mongoose.models.OperationRequest ?? mongoose.model('OperationRequest', schema);
