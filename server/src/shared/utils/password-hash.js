import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const params = Object.freeze({ N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
const prefix = 'scrypt$v1$32768$8$3';
const encodedPattern = /^scrypt\$v1\$32768\$8\$3\$[a-f0-9]{32}\$[a-f0-9]{64}$/;
const dummy = prefix + '$' + '00'.repeat(16) + '$' + '00'.repeat(32);
export const isPasswordHash = value => typeof value === 'string' && encodedPattern.test(value);

export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 1 || password.length > 128) {
    throw new Error('INVALID_PASSWORD_INPUT');
  }
  const salt = randomBytes(16);
  const result = await derive(password, salt, 32, params);
  return prefix + '$' + salt.toString('hex') + '$' + result.toString('hex');
}

export async function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || password.length < 1 || password.length > 128) return false;
  const valid = isPasswordHash(encoded);
  // Use a fixed-cost dummy derivation for unknown users and malformed records.
  // Never interpret a stored plaintext value as a valid credential.
  const [, , , , , salt, digest] = (valid ? encoded : dummy).split('$');
  const actual = await derive(password, Buffer.from(salt, 'hex'), 32, params);
  const matches = timingSafeEqual(actual, Buffer.from(digest, 'hex'));
  return valid && matches;
}
