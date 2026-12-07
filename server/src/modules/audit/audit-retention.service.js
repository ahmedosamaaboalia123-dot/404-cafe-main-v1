import { AuditEvent } from '../../platform/audit/audit-event.model.js';
import { ApiError } from '../../platform/http/api-error.js';
import { assertCanPurgeAudit } from './audit.guard.js';

/**
 * AUD-D05: Sovereign Audit Log Retention & Governance Policy
 * Protects sovereign accounting and financial trails from ever being deleted.
 * Only non-critical ephemeral system pings and telemetry samples may be pruned.
 */

// Protected sovereign modules: absolute prohibition against automated or manual deletion
const PROTECTED_MODULES = Object.freeze([
  'ORDERS',
  'EMPLOYEES',
  'DRAWER',
  'INVENTORY',
  'FINANCE',
  'SECURITY',
  'TABLES'
]);

/**
 * Purges strictly ephemeral telemetry and heartbeat events older than the specified retention window.
 *
 * @param {Object} options - Purge configuration
 * @param {number} [options.olderThanDays=90] - Days threshold
 * @param {Object} context - Execution context (user permissions, session)
 * @returns {Promise<{ deletedCount: number, cutoffDate: Date }>} Result of the retention operation
 */
export async function purgeEphemeralAuditLogs(options = {}, context = {}) {
  // Enforce sovereign authorization
  assertCanPurgeAudit(context.permissions || context.user?.permissions || []);

  const days = Math.max(30, Number(options.olderThanDays) || 90);
  const cutoffDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const model = context.auditModel ?? AuditEvent;

  // Strict safety query: Only transient system heartbeats can be purged
  const safeQuery = {
    module: { $in: ['TELEMETRY', 'SYSTEM_HEARTBEAT', 'DEBUG'] },
    eventType: { $in: ['HEARTBEAT', 'DEBUG_PING', 'TEMP_PROBE', 'TELEMETRY_SAMPLE'] },
    severity: 'INFO',
    occurredAt: { $lt: cutoffDate }
  };

  const result = await model.deleteMany(safeQuery, { session: context.session || null });

  return {
    deletedCount: result.deletedCount || 0,
    cutoffDate,
    protectedModules: PROTECTED_MODULES
  };
}

/**
 * Verifies if an event type is protected under immutable ledger principles.
 */
export function isEventProtectedFromRetention(moduleName) {
  if (!moduleName) return true;
  return PROTECTED_MODULES.includes(String(moduleName).toUpperCase());
}
