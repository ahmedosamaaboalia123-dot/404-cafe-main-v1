import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    actorId: { type: String, required: true },
    scope: { type: String, required: true },
    key: { type: String, required: true },
    requestHash: { type: String, required: true },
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
    leaseUntil: { type: Date, required: true },
    completedAt: Date,
    failedAt: Date,
    unknownOutcomeAt: Date,
    // Set ONLY on non-permanent terminal records (e.g. FAILED or explicitly non-permanent COMPLETED)
    // so PROCESSING, UNKNOWN_OUTCOME, and permanent financial COMPLETED records NEVER expire via TTL.
    expiresAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);

schema.index({ actorId: 1, scope: 1, key: 1 }, { unique: true });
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
