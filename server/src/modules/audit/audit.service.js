import { writeAudit } from '../../platform/audit/audit-writer.js';
import { resolvePersistenceContext } from '../../platform/database/persistence-context.js';
import { sanitizeAuditPayload } from '../../platform/audit/audit-domain.core.js';

/**
 * AUD-D16: Secure Direct Ingestion Audit Service
 * Decouples internal audit logging from the Outbox message broker.
 * High-frequency operational audit records are written directly to MongoDB
 * via an atomic O(1) non-blocking writer without filling the Outbox queue.
 */

/**
 * Records an operational audit event with non-blocking error isolation.
 *
 * @param {Object} payload - The audit event payload
 * @param {Object} context - Execution context (session, actor, correlationId, etc.)
 * @returns {Promise<Object|null>} The saved audit event or null on failure in nonBlocking mode.
 */
export async function recordAuditEvent(payload = {}, context = {}) {
  context = resolvePersistenceContext(context, { required: context.requireTransaction === true });
  try {
    const sanitizedMetadata = sanitizeAuditPayload(payload.metadataSafe || {});
    const sanitizedChanges = sanitizeAuditPayload(payload.changesSafe || null);

    const safeEvent = {
      module: payload.module || 'SYSTEM',
      eventType: payload.eventType || 'GENERAL_ACTIVITY',
      action: payload.action || 'نشاط عام',
      actor: payload.actor || context.actor || { type: 'SYSTEM', name: 'النظام الآلي' },
      entity: payload.entity || { type: 'General', id: 'system' },
      result: payload.result || 'SUCCESS',
      severity: payload.severity || 'INFO',
      metadataSafe: sanitizedMetadata,
      changesSafe: sanitizedChanges,
      occurredAt: payload.occurredAt || new Date()
    };

    return await writeAudit(safeEvent, {
      nonBlocking: true,
      requireTransaction: false,
      ...context
    });
  } catch (err) {
    console.error('Audit service non-blocking error caught:', err.message);
    if (context.throwOnError === true || context.session != null || context.protectedMutation) {
      throw err;
    }
    return null;
  }
}

/**
 * Convenience helper to record entity-specific audit events.
 */
export async function recordEntityEvent(entityType, entityId, action, options = {}, context = {}) {
  return recordAuditEvent(
    {
      module: options.module || 'SYSTEM',
      eventType: options.eventType || `${entityType.toUpperCase()}_ACTIVITY`,
      action,
      entity: {
        type: entityType,
        id: String(entityId),
        snapshot: options.snapshot || null
      },
      actor: options.actor,
      result: options.result || 'SUCCESS',
      severity: options.severity || 'INFO',
      metadataSafe: options.metadata || {},
      changesSafe: options.changes || null
    },
    context
  );
}

/**
 * Convenience helper to record security/authorization audit events.
 */
export async function recordSecurityEvent(action, options = {}, context = {}) {
  return recordAuditEvent(
    {
      module: 'SECURITY',
      eventType: options.eventType || 'SECURITY_ALERT',
      action,
      actor: options.actor,
      entity: options.entity || { type: 'SecurityContext', id: 'auth' },
      result: options.result || 'DENIED',
      severity: options.severity || 'WARNING',
      metadataSafe: {
        ip: options.ip || null,
        userAgent: options.userAgent || null,
        reason: options.reason || null,
        ...options.metadata
      }
    },
    context
  );
}
