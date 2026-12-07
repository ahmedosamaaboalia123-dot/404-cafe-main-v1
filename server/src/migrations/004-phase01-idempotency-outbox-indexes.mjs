import mongoose from 'mongoose';

const COMPLETED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FAILED_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Phase 01 additive migration:
 * 1. Replaces the legacy unconditional createdAt TTL index on `operationrequests`
 *    with a safe partial TTL index on `expiresAt` covering ONLY terminal
 *    COMPLETED / FAILED records so PROCESSING and UNKNOWN_OUTCOME records are
 *    never silently purged.
 * 2. Backfills `expiresAt` on existing terminal COMPLETED / FAILED records that
 *    lack it, without modifying PROCESSING or UNKNOWN_OUTCOME records.
 * 3. Ensures `jobleases` coordination indexes exist.
 */
export async function up(context = {}) {
  const db = context.connection?.db ?? mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection is not available');

  const ops = db.collection('operationrequests');
  const existingOpsIndexes = await ops.indexes().catch(() => []);
  for (const index of existingOpsIndexes) {
    const keys = Object.keys(index.key ?? {});
    if (
      keys.length === 1 &&
      keys[0] === 'createdAt' &&
      index.expireAfterSeconds !== undefined &&
      !index.partialFilterExpression
    ) {
      await ops.dropIndex(index.name);
    }
  }

  await ops.createIndex(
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

  // Backfill expiresAt on terminal records only (idempotent, non-destructive)
  const now = new Date();
  await ops.updateMany(
    { status: 'COMPLETED', expiresAt: { $exists: false } },
    [
      {
        $set: {
          expiresAt: {
            $add: [{ $ifNull: ['$updatedAt', { $ifNull: ['$createdAt', now] }] }, COMPLETED_TTL_MS]
          }
        }
      }
    ]
  );
  await ops.updateMany(
    { status: 'FAILED', expiresAt: { $exists: false } },
    [
      {
        $set: {
          expiresAt: {
            $add: [{ $ifNull: ['$updatedAt', { $ifNull: ['$createdAt', now] }] }, FAILED_TTL_MS]
          }
        }
      }
    ]
  );

  const jobLeases = db.collection('jobleases');
  await jobLeases.createIndex({ name: 1 }, { unique: true, name: 'idx_job_lease_name_unique' });
  await jobLeases.createIndex(
    { leaseUntil: 1 },
    { expireAfterSeconds: 3600, name: 'idx_job_lease_ttl' }
  );
}
