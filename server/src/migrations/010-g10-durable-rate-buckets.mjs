import mongoose from 'mongoose';
export async function up(context = {}) {
  const db = context.connection?.db ?? mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection is not available');
  await db.collection('securityratebuckets').createIndex({ expiresAt: 1 }, { name: 'idx_security_rate_expiry', expireAfterSeconds: 0 });
}
