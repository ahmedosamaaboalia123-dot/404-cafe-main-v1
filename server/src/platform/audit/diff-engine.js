import { redactSensitive } from '../observability/redact.js';

/**
 * AUD-C10: Pure High-Performance Entity Diff Engine
 * Calculates shallow and nested property changes between entity states in O(K) complexity.
 * Strips unmodified and ignored fields, redacting sensitive tokens before persistence.
 */

const DEFAULT_IGNORED_KEYS = new Set([
  '_id',
  'id',
  '__v',
  'updatedAt',
  'createdAt',
  'password',
  'passwordHash',
  'token',
  'refreshToken'
]);

/**
 * Deep equality check for primitives, arrays, and plain objects.
 */
function areValuesEqual(a, b) {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return a === b;
  if (typeof a !== 'object' || typeof b !== 'object') return false;

  if (a instanceof Date && b instanceof Date) {
    return a.getTime() === b.getTime();
  }

  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Computes difference between two snapshots.
 *
 * @param {Object} before - State before change
 * @param {Object} after - State after change
 * @param {Object} options - Configuration options
 * @param {string[]} [options.allowlist] - Only inspect these keys
 * @param {string[]} [options.denylist] - Ignore these keys
 * @returns {Object} Structured diff object
 */
export function calculateEntityDiff(before = {}, after = {}, options = {}) {
  const b = before && typeof before === 'object' ? (typeof before.toObject === 'function' ? before.toObject() : before) : {};
  const a = after && typeof after === 'object' ? (typeof after.toObject === 'function' ? after.toObject() : after) : {};

  const allowlist = Array.isArray(options.allowlist) ? new Set(options.allowlist) : null;
  const denylist = new Set([...DEFAULT_IGNORED_KEYS, ...(options.denylist || [])]);

  const allKeys = new Set([...Object.keys(b), ...Object.keys(a)]);
  const diff = {};
  const summaryAr = [];

  for (const key of allKeys) {
    if (denylist.has(key)) continue;
    if (allowlist && !allowlist.has(key)) continue;

    const valBefore = b[key];
    const valAfter = a[key];

    if (!areValuesEqual(valBefore, valAfter)) {
      const isAdded = valBefore === undefined && valAfter !== undefined;
      const isRemoved = valBefore !== undefined && valAfter === undefined;
      const type = isAdded ? 'ADDED' : isRemoved ? 'REMOVED' : 'MODIFIED';

      diff[key] = {
        before: valBefore ?? null,
        after: valAfter ?? null,
        type
      };

      if (isAdded) {
        summaryAr.push(`إضافة ${key}: ${JSON.stringify(valAfter)}`);
      } else if (isRemoved) {
        summaryAr.push(`حذف ${key}`);
      } else {
        summaryAr.push(`تعديل ${key} من (${JSON.stringify(valBefore)}) إلى (${JSON.stringify(valAfter)})`);
      }
    }
  }

  return {
    hasChanges: Object.keys(diff).length > 0,
    diff: redactSensitive(diff),
    summaryAr: summaryAr.join(' · ')
  };
}
