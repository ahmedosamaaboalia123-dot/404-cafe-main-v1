import crypto from 'node:crypto';
import os from 'node:os';
import { JobLease } from './job-lease.model.js';

const PROCESS_OWNER_ID = `worker:${os.hostname()}:${process.pid}:${crypto.randomUUID().slice(0, 8)}`;

export function getJobLeaseOwnerId() {
  return PROCESS_OWNER_ID;
}

export async function acquireJobLease(
  name,
  {
    ownerId = PROCESS_OWNER_ID,
    leaseMs = 60_000,
    now = new Date(),
    JobLeaseModel = JobLease
  } = {}
) {
  const leaseUntil = new Date(now.getTime() + Math.max(1_000, Number(leaseMs) || 60_000));
  try {
    const doc = await JobLeaseModel.findOneAndUpdate(
      {
        name,
        $or: [{ leaseUntil: { $lte: now } }, { ownerId }]
      },
      {
        $set: { ownerId, leaseUntil, acquiredAt: now },
        $inc: { fencingToken: 1 }
      },
      { upsert: true, new: true }
    );
    return doc;
  } catch (error) {
    if (error?.code === 11000) {
      return null;
    }
    throw error;
  }
}

export async function releaseJobLease(
  name,
  { ownerId = PROCESS_OWNER_ID, fencingToken, JobLeaseModel = JobLease } = {}
) {
  const filter = { name, ownerId };
  if (fencingToken !== undefined && fencingToken !== null) {
    filter.fencingToken = fencingToken;
  }
  return JobLeaseModel.deleteOne(filter);
}

export async function withJobLease(name, callback, options = {}) {
  const lease = await acquireJobLease(name, options);
  if (!lease) {
    return { skipped: true, reason: 'LEASE_HELD' };
  }
  try {
    const result = await callback(lease);
    return { skipped: false, result };
  } finally {
    await releaseJobLease(name, {
      ownerId: lease.ownerId,
      fencingToken: lease.fencingToken,
      JobLeaseModel: options.JobLeaseModel
    }).catch(() => null);
  }
}
