/**
 * AUD-F20: Pure Domain Core for Audit Ingestion
 * Completely stripped of business logic, database queries, or external side effects.
 * Provides PII Sanitization, Actor Snapshot Construction, and Payload Validation.
 */

import { redactFinancialPii } from './pii-sanitizer.js';

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordplaintext',
  'passwordhash',
  'refreshtoken',
  'accesstoken',
  'token',
  'pin',
  'secret',
  'authorization',
  'creditcard',
  'cvv',
  'financialintegrityhash'
]);

/**
 * Deeply sanitizes an object to redact any sensitive PII data and financial secrets
 */
export function sanitizeAuditPayload(data, depth = 0) {
  if (data === null || data === undefined) return data;
  if (depth > 6) return '[MAX_DEPTH]';

  // Apply financial PII redaction layer first
  const financiallyCleaned = redactFinancialPii(data, depth);
  if (financiallyCleaned === null || typeof financiallyCleaned !== 'object' || financiallyCleaned instanceof Date) {
    return financiallyCleaned;
  }

  if (Array.isArray(financiallyCleaned)) {
    return financiallyCleaned.map((item) => sanitizeAuditPayload(item, depth + 1));
  }

  const sanitized = {};
  for (const [key, value] of Object.entries(financiallyCleaned)) {
    const lower = key.toLowerCase();
    if (SENSITIVE_KEYS.has(lower) || lower.includes('password') || lower.includes('token')) {
      sanitized[key] = '[REDACTED]';
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = sanitizeAuditPayload(value, depth + 1);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

/**
 * AUD-F06: Builds immutable actor snapshot for audit trail
 */
export function buildActorSnapshot(actor = {}, context = {}) {
  const id = actor.id ?? context.actorId ?? 'system';
  const type = (actor.type ?? context.actorType ?? 'EMPLOYEE').toUpperCase();
  const name =
    actor.name ??
    context.actorName ??
    (type === 'SYSTEM' ? 'نظام التشغيل الآلي' : type === 'GUEST' ? 'ضيف الطاولة' : 'غير محدد');
  const roleName = actor.roleName ?? context.roleName ?? context.role?.name ?? null;
  const employeeCode = actor.employeeCode ?? context.employeeCode ?? null;

  return {
    id: String(id),
    type,
    name: String(name).trim(),
    roleName: roleName ? String(roleName).trim() : null,
    employeeCode: employeeCode ? String(employeeCode).trim() : null
  };
}

/**
 * Validates that minimum required audit fields exist
 */
export function validateAuditStructure(event) {
  if (!event || typeof event !== 'object') {
    throw new Error('Audit event must be an object');
  }
  const required = ['eventType', 'module', 'action', 'result', 'severity'];
  for (const field of required) {
    if (!event[field]) {
      throw new Error(`Audit event missing mandatory field: ${field}`);
    }
  }
  return true;
}
