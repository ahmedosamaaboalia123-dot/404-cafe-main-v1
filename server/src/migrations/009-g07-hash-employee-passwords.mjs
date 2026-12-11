import mongoose from 'mongoose';
import { hashPassword, isPasswordHash, verifyPassword } from '../shared/utils/password-hash.js';

// Run with all older application instances stopped. Each row is an atomic
// compare-and-set; rerunning after interruption preserves already migrated rows.
export async function up(context = {}) {
  const db = context.connection?.db ?? mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection is not available');
  const employees = db.collection('employees');
  const rows = employees.find({}, { projection: { _id: 1, passwordPlainText: 1, passwordHash: 1 }, batchSize: 50 });
  for await (const row of rows) {
    const legacy = Object.hasOwn(row, 'passwordPlainText');
    if (!legacy && isPasswordHash(row.passwordHash)) continue;
    if (typeof row.passwordPlainText !== 'string' || row.passwordPlainText.length < 1 || row.passwordPlainText.length > 128) {
      throw new Error('G07_CREDENTIAL_REQUIRES_ADMIN_RESET:' + row._id);
    }
    if (row.passwordHash != null && (!isPasswordHash(row.passwordHash) || !(await verifyPassword(row.passwordPlainText, row.passwordHash)))) {
      throw new Error('G07_CONFLICTING_CREDENTIAL_REQUIRES_ADMIN_RESET:' + row._id);
    }
    const encoded = row.passwordHash ?? await hashPassword(row.passwordPlainText);
    // Never include the password in logs or a persisted migration error.
    let result;
    try {
      result = await employees.updateOne({
        _id: row._id, passwordPlainText: row.passwordPlainText,
        passwordHash: row.passwordHash ?? null
      }, { $set: { passwordHash: encoded }, $unset: { passwordPlainText: '' } });
    } catch {
      throw new Error('G07_CREDENTIAL_UPDATE_FAILED:' + row._id);
    }
    if (result.matchedCount !== 1) throw new Error('G07_CREDENTIAL_CHANGED_RETRY_MIGRATION:' + row._id);
  }
  if (await employees.countDocuments({ passwordPlainText: { $exists: true } })) {
    throw new Error('G07_PLAINTEXT_CREDENTIALS_REMAIN');
  }
}
