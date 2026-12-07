/**
 * 404 Coffee & Restaurant ERP - Sprint 26 Automated Architectural Test Suite
 * Module 5: Cloud Backup & Disaster Recovery (BCK-01 through BCK-06)
 *
 * Verifies:
 * 1. BCK-01: Hourly backup daemon, GZIP compression, AES-256-GCM encryption & roundtrip restore.
 * 2. BCK-02: Google Drive Cloud Adapter, local fail-safe vaulting & backup listing.
 * 3. BCK-03: 168-Hour Immutable Retention Policy (WORM) & rejection of deletion inside 168h.
 * 4. BCK-04: SHA-256 Checksum calculation & detection of bit-rot and ciphertext tampering.
 * 5. BCK-05: 3-Click Disaster Recovery protocol, pre-restore safety snapshot & admin router.
 * 6. BCK-06: Critical alert notifications & integration with audit event dictionary.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
const serverDir = path.resolve(rootDir, 'server');
const testVaultDir = path.resolve(serverDir, 'backups', 'test-sp26-vault');

console.log('================================================================');
console.log('🚀 RUNNING COMPREHENSIVE ARCHITECTURAL SUITE FOR SPRINT 26 (BCK)');
console.log('================================================================\n');

let totalTests = 0;
let passedTests = 0;

function runTest(description, testFn) {
  totalTests++;
  try {
    testFn();
    console.log(`  ✅ [PASS] ${description}`);
    passedTests++;
  } catch (error) {
    console.error(`  ❌ [FAIL] ${description}`);
    console.error(`     Error: ${error.message}\n`);
    throw error;
  }
}

async function runAsyncTest(description, testFn) {
  totalTests++;
  try {
    await testFn();
    console.log(`  ✅ [PASS] ${description}`);
    passedTests++;
  } catch (error) {
    console.error(`  ❌ [FAIL] ${description}`);
    console.error(`     Error: ${error.message}\n`);
    throw error;
  }
}

// Clean test vault before running
try {
  fs.rmSync(testVaultDir, { recursive: true, force: true });
} catch (_e) {}

// -----------------------------------------------------------------------------
// SUITE 1: BCK-01 - Hourly Backup Daemon & AES-256-GCM Encryption
// -----------------------------------------------------------------------------
console.log('--- SUITE 1: BCK-01 Hourly Backup Daemon & AES-256-GCM Encryption ---');

const backupJobPath = path.resolve(serverDir, 'src', 'platform', 'backup', 'backup.job.js');
let testBackupManifest = null;
const testSecret = 'test-encryption-key-for-sp26-backup-32-chars';

await runAsyncTest('1.1: backup.job.js exists and exports encryption and backup utilities', async () => {
  assert.ok(fs.existsSync(backupJobPath), 'backup.job.js must exist');
  const mod = await import('../../server/src/platform/backup/backup.job.js');
  assert.equal(typeof mod.performBackup, 'function');
  assert.equal(typeof mod.restoreBackupFromFile, 'function');
  assert.equal(typeof mod.deriveEncryptionKey, 'function');
  assert.equal(typeof mod.encryptPayload, 'function');
  assert.equal(typeof mod.decryptPayload, 'function');

  const derived = mod.deriveEncryptionKey(testSecret);
  assert.equal(derived.length, 32, 'Derived key must strictly be 32 bytes (256 bits)');
});

await runAsyncTest('1.2: performBackup exports, compresses GZIP, and encrypts with AES-256-GCM', async () => {
  const { performBackup } = await import('../../server/src/platform/backup/backup.job.js');
  const sampleData = {
    employees: [{ id: 'EMP-001', name: 'Karim Cashier' }],
    orders: [{ id: 'ORD-100', total: 150 }]
  };

  testBackupManifest = await performBackup({
    storageDir: testVaultDir,
    encryptionSecret: testSecret,
    sampleData
  });

  assert.ok(testBackupManifest.backupId.startsWith('bck-'));
  assert.ok(testBackupManifest.filename.endsWith('.bck.enc'));
  assert.ok(fs.existsSync(testBackupManifest.filepath));
  assert.ok(testBackupManifest.sizeBytes > 50);
  assert.equal(typeof testBackupManifest.checksumSha256, 'string');
  assert.equal(testBackupManifest.checksumSha256.length, 64, 'SHA-256 must be 64 hex characters');
});

runTest('1.3: restoreBackupFromFile successfully decrypts, gunzips, and recovers data', async () => {
  const { restoreBackupFromFile } = await import('../../server/src/platform/backup/backup.job.js');
  const restored = restoreBackupFromFile(testBackupManifest.filepath, testSecret);

  assert.ok(restored.metadata, 'Restored data must contain metadata');
  assert.equal(restored.metadata.backupId, testBackupManifest.backupId);
  assert.equal(restored.collections.employees[0].name, 'Karim Cashier');
  assert.equal(restored.collections.orders[0].total, 150);
});

// -----------------------------------------------------------------------------
// SUITE 2: BCK-02 - Google Drive Cloud Adapter & Local Fail-Safe Vaulting
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 2: BCK-02 Google Drive Cloud Adapter & Local Vaulting ---');

const gdriveAdapterPath = path.resolve(serverDir, 'src', 'platform', 'backup', 'gdrive.adapter.js');
let gdriveAdapter = null;

await runAsyncTest('2.1: gdrive.adapter.js exists and exports GoogleDriveBackupAdapter', async () => {
  assert.ok(fs.existsSync(gdriveAdapterPath), 'gdrive.adapter.js must exist');
  const { createGoogleDriveAdapter, GoogleDriveBackupAdapter } = await import('../../server/src/platform/backup/gdrive.adapter.js');
  assert.ok(GoogleDriveBackupAdapter);
  gdriveAdapter = createGoogleDriveAdapter({ localVaultDir: testVaultDir, simulationMode: true });
  assert.equal(gdriveAdapter.simulationMode, true);
});

await runAsyncTest('2.2: uploadBackup stores archive in local vault and yields cloud metadata', async () => {
  const uploadResult = await gdriveAdapter.uploadBackup({
    filepath: testBackupManifest.filepath,
    filename: testBackupManifest.filename,
    metadata: testBackupManifest
  });

  assert.equal(uploadResult.success, true);
  assert.equal(uploadResult.cloudStatus, 'synced');
  assert.equal(uploadResult.cloudProvider, 'GoogleDrive');
  assert.ok(uploadResult.fileId.startsWith('gdrive-'));
  assert.ok(uploadResult.webViewLink.includes('drive.google.com'));
});

await runAsyncTest('2.3: listBackups lists stored archives sorted descending by date', async () => {
  const backups = await gdriveAdapter.listBackups();
  assert.ok(Array.isArray(backups));
  assert.ok(backups.length >= 1);
  const found = backups.find((b) => b.backupId === testBackupManifest.backupId);
  assert.ok(found, 'Uploaded backup must be listed');
  assert.equal(found.sizeBytes, testBackupManifest.sizeBytes);
});

// -----------------------------------------------------------------------------
// SUITE 3: BCK-03 - 168-Hour Immutable Retention Policy (WORM Policy)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 3: BCK-03 168-Hour Immutable Retention Policy ---');

const retentionPath = path.resolve(serverDir, 'src', 'platform', 'backup', 'retention.policy.js');

runTest('3.1: retention.policy.js enforces RETENTION_WORM_HOURS = 168', async () => {
  assert.ok(fs.existsSync(retentionPath), 'retention.policy.js must exist');
  const { RETENTION_WORM_HOURS, isProtectedByWormPolicy, assertDeletionAllowed, WormPolicyViolationError } = await import(
    '../../server/src/platform/backup/retention.policy.js'
  );
  assert.equal(RETENTION_WORM_HOURS, 168, 'WORM policy must strictly equal 168 hours (7 days)');

  // Newly created backup (< 168h) is locked
  const freshBackup = { backupId: 'bck-fresh', createdAt: new Date().toISOString() };
  assert.equal(isProtectedByWormPolicy(freshBackup.createdAt), true, 'Fresh backup must be WORM-protected');

  // assertDeletionAllowed must strictly throw 403 on fresh backup
  assert.throws(
    () => assertDeletionAllowed(freshBackup),
    (err) => err instanceof WormPolicyViolationError && err.code === 'WORM_POLICY_VIOLATION' && err.statusCode === 403
  );

  // Old backup (175 hours old) is unlocked
  const oldDate = new Date(Date.now() - 175 * 3600 * 1000).toISOString();
  const oldBackup = { backupId: 'bck-old', createdAt: oldDate };
  assert.equal(isProtectedByWormPolicy(oldBackup.createdAt), false, 'Backup > 168h is not WORM-protected');
  assert.equal(assertDeletionAllowed(oldBackup), true, 'Deletion allowed for backup > 168h');
});

runTest('3.2: pruneExpiredBackups NEVER touches any backup inside the 168-hour window', async () => {
  const { pruneExpiredBackups } = await import('../../server/src/platform/backup/retention.policy.js');
  const now = Date.now();
  const candidates = [
    { backupId: 'bck-1h', createdAt: new Date(now - 1 * 3600 * 1000).toISOString() },
    { backupId: 'bck-100h', createdAt: new Date(now - 100 * 3600 * 1000).toISOString() },
    { backupId: 'bck-167h', createdAt: new Date(now - 167 * 3600 * 1000).toISOString() },
    { backupId: 'bck-800h', createdAt: new Date(now - 800 * 3600 * 1000).toISOString() } // ~33 days old
  ];

  const result = pruneExpiredBackups(candidates, { referenceTime: now, maxAgeDays: 30 });
  assert.equal(result.wormProtectedCount, 3, 'Exactly 3 backups must be worm-protected');
  assert.equal(result.deleted.length, 1, 'Only the 800h backup can be pruned');
  assert.equal(result.deleted[0].backupId, 'bck-800h');
});

// -----------------------------------------------------------------------------
// SUITE 4: BCK-04 - SHA-256 Checksum & Bit-Rot Integrity Checker
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 4: BCK-04 SHA-256 Checksum & Bit-Rot Detection ---');

const integrityPath = path.resolve(serverDir, 'src', 'platform', 'backup', 'integrity.checker.js');

runTest('4.1: integrity.checker.js accurately calculates SHA-256 checksum', async () => {
  assert.ok(fs.existsSync(integrityPath), 'integrity.checker.js must exist');
  const { computeFileChecksum } = await import('../../server/src/platform/backup/integrity.checker.js');
  const checksum = computeFileChecksum(testBackupManifest.filepath);
  assert.equal(checksum, testBackupManifest.checksumSha256, 'Computed SHA-256 must match manifest');
});

runTest('4.2: verifyBackupIntegrity verifies valid archive and detects corruption / bit rot', async () => {
  const { verifyBackupIntegrity } = await import('../../server/src/platform/backup/integrity.checker.js');

  // 1. Valid test
  const validRes = verifyBackupIntegrity({
    filepath: testBackupManifest.filepath,
    expectedChecksum: testBackupManifest.checksumSha256,
    encryptionSecret: testSecret
  });
  assert.equal(validRes.valid, true);
  assert.equal(validRes.checksumMatches, true);
  assert.equal(validRes.decryptable, true);

  // 2. Checksum mismatch test
  const badChecksumRes = verifyBackupIntegrity({
    filepath: testBackupManifest.filepath,
    expectedChecksum: '0000000000000000000000000000000000000000000000000000000000000000',
    encryptionSecret: testSecret
  });
  assert.equal(badChecksumRes.valid, false);
  assert.equal(badChecksumRes.checksumMatches, false);
  assert.ok(badChecksumRes.error.includes('CHECKSUM_MISMATCH'));

  // 3. Bit-Rot (tampered ciphertext) test
  const tamperedPath = path.join(testVaultDir, 'tampered.bck.enc');
  const originalBytes = fs.readFileSync(testBackupManifest.filepath);
  // Flip byte inside ciphertext
  originalBytes[originalBytes.length - 10] ^= 0xff;
  fs.writeFileSync(tamperedPath, originalBytes);

  const bitRotRes = verifyBackupIntegrity({
    filepath: tamperedPath,
    encryptionSecret: testSecret
  });
  assert.equal(bitRotRes.valid, false);
  assert.equal(bitRotRes.decryptable, false);
  assert.ok(bitRotRes.error.includes('AUTHENTICATION_FAILED'));
});

// -----------------------------------------------------------------------------
// SUITE 5: BCK-05 - 3-Click Disaster Recovery Protocol & Admin API
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 5: BCK-05 3-Click Disaster Recovery Protocol & API ---');

const backupRoutesPath = path.resolve(serverDir, 'src', 'platform', 'backup', 'backup.routes.js');
const backupServicePath = path.resolve(serverDir, 'src', 'platform', 'backup', 'backup.service.js');

runTest('5.1: backup.service.js and backup.routes.js exist and export factories', async () => {
  assert.ok(fs.existsSync(backupRoutesPath), 'backup.routes.js must exist');
  assert.ok(fs.existsSync(backupServicePath), 'backup.service.js must exist');
  const { createBackupService } = await import('../../server/src/platform/backup/backup.service.js');
  const { createBackupRouter } = await import('../../server/src/platform/backup/backup.routes.js');
  assert.ok(createBackupService);
  assert.ok(createBackupRouter);
});

await runAsyncTest('5.2: Disaster Recovery restore requires RESTORE-DATABASE confirmation code', async () => {
  const { createBackupService } = await import('../../server/src/platform/backup/backup.service.js');
  const service = createBackupService({
    adapter: gdriveAdapter,
    encryptionSecret: testSecret
  });

  // Rejects invalid confirmation code
  await assert.rejects(
    () => service.restoreBackup({ backupId: testBackupManifest.backupId, confirmationCode: 'WRONG-CODE' }),
    /Invalid confirmation code/
  );

  // Succeeds with RESTORE-DATABASE confirmation code
  const restoreRes = await service.restoreBackup({
    backupId: testBackupManifest.backupId,
    confirmationCode: 'RESTORE-DATABASE',
    user: { name: 'Lead Architect', employeeCode: 'ADM-001' }
  });

  assert.equal(restoreRes.success, true);
  assert.ok(restoreRes.restoredCollections >= 1);
  assert.ok(restoreRes.preRestoreSnapshotId, 'Must take automatic pre-restore safety snapshot');
});

await runAsyncTest('5.3: BackupService enforces 168-hour WORM on deleteBackup', async () => {
  const { createBackupService } = await import('../../server/src/platform/backup/backup.service.js');
  const service = createBackupService({
    adapter: gdriveAdapter,
    encryptionSecret: testSecret
  });

  // Deletion of fresh backup must be blocked by WORM
  await assert.rejects(
    () => service.deleteBackup(testBackupManifest.backupId),
    (err) => err.code === 'WORM_POLICY_VIOLATION' && err.statusCode === 403
  );
});

// -----------------------------------------------------------------------------
// SUITE 6: BCK-06 - Audit Action Dictionary & Failure Notifier
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 6: BCK-06 Failure Notification & Audit Logging ---');

const notifierPath = path.resolve(serverDir, 'src', 'platform', 'backup', 'backup.notifier.js');

runTest('6.1: action-dictionary.js includes sovereign BACKUP audit entries', async () => {
  const { AUDIT_EVENT_DICTIONARY, MODULE_LABELS } = await import('../../server/src/modules/audit/action-dictionary.js');
  assert.ok(AUDIT_EVENT_DICTIONARY.BACKUP_CREATED, 'Must define BACKUP_CREATED');
  assert.ok(AUDIT_EVENT_DICTIONARY.BACKUP_FAILED, 'Must define BACKUP_FAILED');
  assert.equal(AUDIT_EVENT_DICTIONARY.BACKUP_FAILED.defaultSeverity, 'CRITICAL');
  assert.ok(AUDIT_EVENT_DICTIONARY.BACKUP_RESTORED, 'Must define BACKUP_RESTORED');
  assert.equal(AUDIT_EVENT_DICTIONARY.BACKUP_RESTORED.defaultSeverity, 'CRITICAL');
  assert.ok(AUDIT_EVENT_DICTIONARY.BACKUP_DELETION_BLOCKED, 'Must define BACKUP_DELETION_BLOCKED');
  assert.equal(MODULE_LABELS.BACKUP, 'النسخ الاحتياطي والكوارث');
});

await runAsyncTest('6.2: BackupNotifier formats CRITICAL failure alerts', async () => {
  assert.ok(fs.existsSync(notifierPath), 'backup.notifier.js must exist');
  const { BackupNotifier } = await import('../../server/src/platform/backup/backup.notifier.js');
  const notifier = new BackupNotifier({ logger: { error: () => {}, info: () => {}, warn: () => {} } });

  const alert = await notifier.notifyFailure({
    error: new Error('Network WAN failure during cloud stream'),
    stage: 'cloud_upload',
    backupId: 'bck-999'
  });

  assert.equal(alert.level, 'CRITICAL');
  assert.equal(alert.event, 'BACKUP_FAILED');
  assert.equal(alert.backupId, 'bck-999');
  assert.ok(alert.errorMessage.includes('Network WAN failure'));
});

// -----------------------------------------------------------------------------
// CLEANUP & SUMMARY
// -----------------------------------------------------------------------------
try {
  fs.rmSync(testVaultDir, { recursive: true, force: true });
} catch (_e) {}

console.log('\n================================================================');
console.log(`🎉 ALL SPRINT 26 TESTS PASSED: ${passedTests} / ${totalTests} (100% SUCCESS)`);
console.log('🛡️  Module 5 (Cloud Backup & Disaster Recovery) Complete & Fully Hardened');
console.log('================================================================\n');
