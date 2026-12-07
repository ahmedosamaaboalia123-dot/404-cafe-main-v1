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
    errorSnapshot: mongoose.Schema.Types.Mixed,
    leaseUntil: { type: Date, required: true },
    completedAt: Date,
    failedAt: Date,
    unknownOutcomeAt: Date,
    // Set ONLY on terminal COMPLETED / FAILED records so PROCESSING & UNKNOWN_OUTCOME never expire via TTL.
    expiresAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);

schema.index({ actorId: 1, scope: 1, key: 1 }, { unique: true });
schema.index({ status: 1, leaseUntil: 1 });
schema.index(
  { expiresAt: 1 },
  {
    name: 'idx_operation_terminal_ttl',
    expireAfterSeconds: 0,
    partialFilterExpression: {
      status: { $in: ['COMPLETED', 'FAILED'] },
      expiresAt: { $type: 'date' }
    }
  }
);

export const OperationRequest =
  mongoose.models.OperationRequest ?? mongoose.model('OperationRequest', schema);
