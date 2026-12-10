import crypto from 'node:crypto';
import os from 'node:os';
import { JobLease } from './job-lease.model.js';

const PROCESS_OWNER_ID = `worker:${os.hostname()}:${process.pid}:${crypto.randomUUID()}`;

export function getJobLeaseOwnerId() {
  return PROCESS_OWNER_ID;
}

export function createAcquisitionId() {
  return crypto.randomUUID();
}

export async function acquireJobLease(
  name,
  {
    ownerId = PROCESS_OWNER_ID,
    acquisitionId = createAcquisitionId(),
    leaseMs = 60_000,
    now = new Date(),
    JobLeaseModel = JobLease
  } = {}
) {
  const safeLeaseMs = Math.max(100, Number(leaseMs) || 60_000);
  const leaseUntil = new Date(now.getTime() + safeLeaseMs);
  try {
    // Only claim if unowned or expired — NEVER allow same ownerId to bypass an active lease
    const doc = await JobLeaseModel.findOneAndUpdate(
      {
        name,
        $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }]
      },
      {
        $set: {
          ownerId,
          acquisitionId,
          leaseUntil,
          acquiredAt: now,
          releasedAt: null
        },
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

export async function renewJobLease(
  name,
  {
    ownerId = PROCESS_OWNER_ID,
    acquisitionId,
    fencingToken,
    leaseMs = 60_000,
    now = new Date(),
    JobLeaseModel = JobLease
  } = {}
) {
  if (!acquisitionId || !Number.isInteger(fencingToken) || fencingToken < 1) {
    return null;
  }
  const safeLeaseMs = Math.max(100, Number(leaseMs) || 60_000);
  return JobLeaseModel.findOneAndUpdate(
    {
      name,
      ownerId,
      acquisitionId,
      fencingToken,
      leaseUntil: { $gt: now }
    },
    {
      $set: {
        leaseUntil: new Date(now.getTime() + safeLeaseMs)
      }
    },
    { new: true }
  );
}

export async function releaseJobLease(
  name,
  {
    ownerId = PROCESS_OWNER_ID,
    acquisitionId,
    fencingToken,
    now = new Date(),
    JobLeaseModel = JobLease
  } = {}
) {
  if (!acquisitionId || !Number.isInteger(fencingToken) || fencingToken < 1) {
    return { matchedCount: 0, modifiedCount: 0 };
  }
  // Preserve the lease document so fencingToken remains strictly monotonic across releases.
  return JobLeaseModel.updateOne(
    { name, ownerId, acquisitionId, fencingToken },
    {
      $set: {
        ownerId: null,
        acquisitionId: null,
        leaseUntil: null,
        releasedAt: now
      }
    }
  );
}

export async function withJobLease(name, callback, options = {}) {
  const leaseMs = Math.max(100, Number(options.leaseMs) || 60_000);
  const renewIntervalMs =
    options.renewIntervalMs !== undefined
      ? Math.max(20, Number(options.renewIntervalMs))
      : Math.max(50, Math.floor(leaseMs / 3));

  const lease = await acquireJobLease(name, options);
  if (!lease) {
    return { skipped: true, reason: 'LEASE_HELD' };
  }

  const controller = new AbortController();
  let lost = false;
  let renewTimer = null;
  let renewCount = 0;
  let pendingRenewal = null;
  let expiresAt = new Date(lease.leaseUntil).getTime();

  const stopRenewal = () => {
    if (renewTimer) {
      clearInterval(renewTimer);
      renewTimer = null;
    }
  };

  const markLost = (reason = 'JOB_LEASE_LOST') => {
    if (lost) return;
    lost = true;
    stopRenewal();
    if (!controller.signal.aborted) {
      controller.abort(new Error(reason));
    }
  };

  if (options.enableRenewal !== false) {
    renewTimer = setInterval(() => {
      if (lost || pendingRenewal) return;
      pendingRenewal = (async () => {
      try {
        const renewed = await renewJobLease(name, {
          ownerId: lease.ownerId,
          acquisitionId: lease.acquisitionId,
          fencingToken: lease.fencingToken,
          leaseMs,
          JobLeaseModel: options.JobLeaseModel
        });
        if (!renewed) {
          markLost('JOB_LEASE_RENEWAL_REJECTED');
        } else {
          expiresAt = new Date(renewed.leaseUntil).getTime();
          renewCount += 1;
        }
      } catch {
        markLost('JOB_LEASE_RENEWAL_ERROR');
      }
      })().finally(() => { pendingRenewal = null; });
    }, renewIntervalMs);
    renewTimer.unref?.();
  }

  const isValid = () => {
    if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt) markLost('JOB_LEASE_EXPIRED');
    return !lost && !controller.signal.aborted;
  };
  const leaseHandle = {
    name,
    ownerId: lease.ownerId,
    acquisitionId: lease.acquisitionId,
    fencingToken: lease.fencingToken,
    signal: controller.signal,
    isValid,
    getRenewCount: () => renewCount,
    assertOwned: () => {
      if (!isValid()) {
        const err = new Error(`Job lease lost for ${name}`);
        err.code = 'JOB_LEASE_LOST';
        throw err;
      }
    }
  };

  try {
    const result = await callback(leaseHandle);
    stopRenewal();
    if (pendingRenewal) await pendingRenewal;
    isValid();
    return { skipped: false, result, renewCount, lost };
  } finally {
    stopRenewal();
    if (pendingRenewal) await pendingRenewal;
    if (isValid()) {
      await releaseJobLease(name, {
        ownerId: lease.ownerId,
        acquisitionId: lease.acquisitionId,
        fencingToken: lease.fencingToken,
        JobLeaseModel: options.JobLeaseModel
      }).catch(() => null);
    }
  }
}
