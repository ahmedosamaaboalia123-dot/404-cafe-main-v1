import mongoose from 'mongoose';

// Preserve all surviving operation identities. Never infer a rollback for legacy records.
// Run with old writers drained; records already deleted by historical TTL cannot be recovered here.
export async function up(context = {}) {
  const db = context.connection?.db ?? mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection is not available');
  const ops = db.collection('operationrequests');
  await ops.updateMany(
    { $or: [{ permanentDeduplication: { $ne: true } }, { expiresAt: { $ne: null } }] },
    { $set: { permanentDeduplication: true, expiresAt: null } }
  );
}
