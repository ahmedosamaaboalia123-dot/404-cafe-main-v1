import mongoose from 'mongoose';

// Additive: historical identities remain immutable and are not assigned a
// guessed resource slot. The new index covers only opted-in shared operations.
export async function up(context = {}) {
  const db = context.connection?.db ?? mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection is not available');
  await db.collection('operationrequests').createIndex(
    { actorId: 1, scope: 1, coordinationSlot: 1 },
    { name: 'idx_operation_shared_open_slot', unique: true, partialFilterExpression: { coordinationOpen: true } }
  );
}
