import fs from 'node:fs';
import path from 'node:path';

/**
 * 404 Coffee & Restaurant ERP - 168-Hour Immutable Retention Policy
 * Module 5: Cloud Backup & Disaster Recovery (BCK-03)
 *
 * Implements strict WORM (Write Once, Read Many) retention architecture.
 * Absolutely forbids any deletion, tampering, or purging of backups
 * created within the last 168 hours (7 full calendar days) under any circumstance.
 */

export const RETENTION_WORM_HOURS = 168; // 7 days * 24 hours
export const RETENTION_WORM_MS = RETENTION_WORM_HOURS * 60 * 60 * 1000;

export class WormPolicyViolationError extends Error {
  constructor(message, backupDetails = {}) {
    super(message);
    this.name = 'WormPolicyViolationError';
    this.code = 'WORM_POLICY_VIOLATION';
    this.statusCode = 403;
    this.backupDetails = backupDetails;
  }
}

/**
 * Check if a backup timestamp is within the 168-hour immutable protection window
 */
export function isProtectedByWormPolicy(createdAt, referenceTime = Date.now()) {
  const createdMs = typeof createdAt === 'number' ? createdAt : new Date(createdAt).getTime();
  const refMs = typeof referenceTime === 'number' ? referenceTime : new Date(referenceTime).getTime();
  const ageMs = refMs - createdMs;
  return ageMs < RETENTION_WORM_MS;
}

/**
 * Calculate remaining protection hours
 */
export function getRemainingWormProtectionHours(createdAt, referenceTime = Date.now()) {
  const createdMs = typeof createdAt === 'number' ? createdAt : new Date(createdAt).getTime();
  const refMs = typeof referenceTime === 'number' ? referenceTime : new Date(referenceTime).getTime();
  const ageMs = refMs - createdMs;
  const remainingMs = Math.max(0, RETENTION_WORM_MS - ageMs);
  return Math.round((remainingMs / (1000 * 60 * 60)) * 10) / 10;
}

/**
 * Assert that a backup is legally eligible for deletion according to WORM policy.
 * Throws WormPolicyViolationError (403) if inside the 168-hour window.
 */
export function assertDeletionAllowed(backup, referenceTime = Date.now()) {
  const createdAt = backup.createdAt || backup.birthtime || Date.now();
  if (isProtectedByWormPolicy(createdAt, referenceTime)) {
    const remaining = getRemainingWormProtectionHours(createdAt, referenceTime);
    throw new WormPolicyViolationError(
      `WORM_POLICY_VIOLATION: Cannot delete or tamper with backup within 168 hours of creation. Remaining protection: ${remaining} hours.`,
      {
        backupId: backup.backupId || backup.filename || 'unknown',
        createdAt,
        remainingHours: remaining,
        policyHours: RETENTION_WORM_HOURS
      }
    );
  }
  return true;
}

/**
 * Safely prune backups that have exceeded the retention threshold (e.g. 30 days)
 * while strictly guaranteeing that NO backup within the 168-hour WORM window is ever deleted.
 */
export function pruneExpiredBackups(backups = [], options = {}) {
  const referenceTime = options.referenceTime || Date.now();
  const maxAgeDays = options.maxAgeDays || 30;
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;

  const deleted = [];
  const preserved = [];
  let wormProtectedCount = 0;

  for (const backup of backups) {
    const createdAt = backup.createdAt || backup.birthtime;
    const isWormLocked = isProtectedByWormPolicy(createdAt, referenceTime);

    if (isWormLocked) {
      wormProtectedCount++;
      preserved.push({ ...backup, reason: 'WORM_LOCKED' });
      continue;
    }

    const ageMs = referenceTime - new Date(createdAt).getTime();
    if (ageMs > maxAgeMs) {
      // Deletion is legally allowed by policy
      try {
        if (backup.filepath && fs.existsSync(backup.filepath)) {
          fs.unlinkSync(backup.filepath);
        }
        // Also remove sidecars
        const metaSidecar = backup.filepath?.replace('.bck.enc', '.meta.json');
        if (metaSidecar && fs.existsSync(metaSidecar)) fs.unlinkSync(metaSidecar);
        const cloudSidecar = `${backup.filepath}.cloud.json`;
        if (cloudSidecar && fs.existsSync(cloudSidecar)) fs.unlinkSync(cloudSidecar);

        deleted.push(backup);
      } catch (err) {
        preserved.push({ ...backup, error: err.message });
      }
    } else {
      preserved.push({ ...backup, reason: 'WITHIN_RETENTION_WINDOW' });
    }
  }

  return {
    deleted,
    preserved,
    wormProtectedCount,
    totalEvaluated: backups.length
  };
}
