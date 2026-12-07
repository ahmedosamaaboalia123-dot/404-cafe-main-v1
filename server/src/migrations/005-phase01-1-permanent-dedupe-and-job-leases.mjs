import mongoose from 'mongoose';

const REPLAY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Phase 01.1 additive corrective migration (preserves Migration 004 history):
 * 1. Replaces `idx_operation_terminal_ttl` on `operationrequests` with a
 *    partial TTL index restricted strictly to `permanentDeduplication: false`
 *    so permanent financial COMPLETED records are NEVER purged by MongoDB TTL.
 * 2. Backfills `permanentDeduplication: true`, `expiresAt: null`, and
 *    `replayExpiresAt` on existing COMPLETED records without deleting any data.
 * 3. Replaces any unsafe TTL index on `jobleases.leaseUntil` with a plain
 *    index so monotonic `fencingToken` values are never reset by document expiry.
 */
export async function up(context = {}) {
  const db = context.connection?.db ?? mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection is not available');

  const ops = db.collection('operationrequests');
  const existingOpsIndexes = await ops.indexes().catch(() => []);

  for (const index of existingOpsIndexes) {
    const keys = Object.keys(index.key ?? {});
    const isUnsafeCreatedAtTtl =
      keys.length === 1 &&
      keys[0] === 'createdAt' &&
      index.expireAfterSeconds !== undefined &&
      !index.partialFilterExpression;
    const isOldTerminalTtl =
      index.name === 'idx_operation_terminal_ttl' &&
      index.partialFilterExpression?.permanentDeduplication !== false;
    if (isUnsafeCreatedAtTtl || isOldTerminalTtl) {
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
        permanentDeduplication: false,
        expiresAt: { $type: 'date' }
      }
    }
  );
  await ops.createIndex({ status: 1, replayExpiresAt: 1 }, { name: 'status_1_replayExpiresAt_1' });

  const now = new Date();
  await ops.updateMany(
    { status: 'COMPLETED', permanentDeduplication: { $ne: false } },
    [
      {
        $set: {
          permanentDeduplication: true,
          expiresAt: null,
          replayExpiresAt: {
            $ifNull: [
              '$replayExpiresAt',
              { $add: [{ $ifNull: ['$completedAt', { $ifNull: ['$updatedAt', now] }] }, REPLAY_RETENTION_MS] }
            ]
          }
        }
      }
    ]
  );

  await ops.updateMany(
    { status: 'FAILED', permanentDeduplication: { $exists: false } },
    { $set: { permanentDeduplication: false } }
  );

  const jobLeases = db.collection('jobleases');
  const existingLeaseIndexes = await jobLeases.indexes().catch(() => []);
  for (const index of existingLeaseIndexes) {
    const keys = Object.keys(index.key ?? {});
    if (keys.length === 1 && keys[0] === 'leaseUntil' && index.expireAfterSeconds !== undefined) {
      await jobLeases.dropIndex(index.name);
    }
  }

  await jobLeases.createIndex({ name: 1 }, { unique: true, name: 'idx_job_lease_name_unique' });
  await jobLeases.createIndex({ leaseUntil: 1 }, { name: 'idx_job_lease_until' });
}
