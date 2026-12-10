import mongoose from 'mongoose';

// Do not deduplicate or mutate historical assets: refuse startup if existing
// duplicate operation links require a deliberate reconciliation.
export async function up(context = {}) {
  const db = context.connection?.db ?? mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection is not available');
  await db.collection('mediaassets').createIndex({ operationRequestId: 1 }, {
    name: 'idx_media_operation_unique', unique: true,
    partialFilterExpression: { operationRequestId: { $type: 'objectId' } }
  });
}
