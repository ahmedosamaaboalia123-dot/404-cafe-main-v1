import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    ownerId: { type: String, default: null },
    acquisitionId: { type: String, default: null },
    leaseUntil: { type: Date, default: null },
    // Monotonically increasing fencing token; document is preserved on release (never deleted or TTL-purged)
    // so fencingToken cannot reset to 0.
    fencingToken: { type: Number, default: 0, min: 0 },
    acquiredAt: { type: Date, default: null },
    releasedAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);

schema.index({ name: 1 }, { unique: true, name: 'idx_job_lease_name_unique' });
schema.index({ leaseUntil: 1 }, { name: 'idx_job_lease_until' });

export const JobLease = mongoose.models.JobLease ?? mongoose.model('JobLease', schema);
