import mongoose from 'mongoose';

const schema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    ownerId: { type: String, required: true },
    leaseUntil: { type: Date, required: true },
    fencingToken: { type: Number, default: 0 },
    acquiredAt: { type: Date, default: Date.now }
  },
  { timestamps: true, versionKey: false }
);

schema.index({ name: 1 }, { unique: true, name: 'idx_job_lease_name_unique' });
schema.index({ leaseUntil: 1 }, { expireAfterSeconds: 3600, name: 'idx_job_lease_ttl' });

export const JobLease = mongoose.models.JobLease ?? mongoose.model('JobLease', schema);
