import crypto from 'node:crypto';
import fs from 'node:fs';
import { decryptPayload, deriveEncryptionKey, GZIP_MAGIC_BYTES } from './backup.job.js';

/**
 * 404 Coffee & Restaurant ERP - Backup Integrity & Bit-Rot Checker
 * Module 5: Cloud Backup & Disaster Recovery (BCK-04)
 *
 * Computes and matches SHA-256 cryptographic checksums,
 * validates authenticated AES-256-GCM cipher tags,
 * and detects silent storage corruption (Bit-Rot) prior to disaster restoration.
 */

/**
 * Compute SHA-256 Checksum of a file on disk
 */
export function computeFileChecksum(filepath) {
  if (!fs.existsSync(filepath)) {
    throw new Error(`Cannot compute checksum: file not found at ${filepath}`);
  }
  const fileBuffer = fs.readFileSync(filepath);
  return crypto.createHash('sha256').update(fileBuffer).digest('hex');
}

/**
 * Thoroughly verify the integrity, authenticity, and decryptability of a backup archive
 */
export function verifyBackupIntegrity(options = {}) {
  const { filepath, expectedChecksum, encryptionSecret } = options;

  if (!filepath || !fs.existsSync(filepath)) {
    return {
      valid: false,
      checksumMatches: false,
      decryptable: false,
      error: `Backup archive file does not exist: ${filepath}`
    };
  }

  const stat = fs.statSync(filepath);
  if (stat.size < 32) {
    return {
      valid: false,
      checksumMatches: false,
      decryptable: false,
      sizeBytes: stat.size,
      error: 'File size too small to contain valid encrypted payload and IV'
    };
  }

  const fileBuffer = fs.readFileSync(filepath);

  // 1. Checksum Verification
  const actualChecksum = crypto.createHash('sha256').update(fileBuffer).digest('hex');
  const checksumMatches = expectedChecksum ? actualChecksum.toLowerCase() === expectedChecksum.toLowerCase() : true;

  if (!checksumMatches) {
    return {
      valid: false,
      checksumMatches: false,
      decryptable: false,
      actualChecksum,
      expectedChecksum,
      sizeBytes: stat.size,
      error: `CHECKSUM_MISMATCH: Computed SHA-256 [${actualChecksum}] does not match expected [${expectedChecksum}]`
    };
  }

  // 2. Cryptographic Authenticity & Decryptability Verification
  let decryptable = false;
  let sampleDecompressed = false;
  try {
    const key = deriveEncryptionKey(encryptionSecret);
    const decrypted = decryptPayload(fileBuffer, key);

    // Verify GZIP Magic Bytes (0x1F, 0x8B)
    if (decrypted.length >= 2 && decrypted[0] === GZIP_MAGIC_BYTES[0] && decrypted[1] === GZIP_MAGIC_BYTES[1]) {
      decryptable = true;
      sampleDecompressed = true;
    } else {
      return {
        valid: false,
        checksumMatches: true,
        decryptable: true,
        error: 'CORRUPT_PAYLOAD: Decrypted data does not contain valid GZIP header bytes'
      };
    }
  } catch (decErr) {
    return {
      valid: false,
      checksumMatches,
      decryptable: false,
      actualChecksum,
      sizeBytes: stat.size,
      error: `AUTHENTICATION_FAILED: Unable to decrypt archive (${decErr.message}). Ciphertext may be corrupt (bit rot) or key invalid.`
    };
  }

  return {
    valid: true,
    checksumMatches: true,
    decryptable: true,
    actualChecksum,
    sizeBytes: stat.size,
    error: null
  };
}
