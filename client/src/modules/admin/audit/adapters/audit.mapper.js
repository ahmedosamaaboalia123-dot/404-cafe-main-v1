import {
  AUDIT_RESULTS,
  AUDIT_SEVERITIES,
  ACTOR_TYPES,
  EVENT_TYPE_LABELS
} from './audit.adapter';
import { AUDIT_MODULES, ENTITY_LABELS, normalizeEventType } from './audit.labels';

/**
 * AUD-C16: Centralized Audit Mapper
 * Harmonizes frontend/backend contract, ensuring 100% consistent field naming,
 * fallback values, and Arabic localization across all ERP audit components.
 */

export function mapActorSnapshot(actor = {}) {
  if (!actor) return null;
  return {
    id: actor.id ? String(actor.id) : null,
    name: actor.name || 'غير معروف',
    roleName: actor.roleName || null,
    employeeCode: actor.employeeCode || null,
    type: actor.type || 'EMPLOYEE',
    typeLabel: ACTOR_TYPES[actor.type] || actor.type || 'موظف'
  };
}

export function mapEntitySnapshot(entity = {}) {
  if (!entity) return null;
  return {
    id: entity.id ? String(entity.id) : null,
    type: entity.type || 'System',
    typeLabel: ENTITY_LABELS[entity.type] || entity.type || 'سجل بالنظام',
    snapshot: entity.snapshot || null
  };
}

export function mapAuditEvent(raw = {}) {
  if (!raw) return null;

  const normalizedEventType = normalizeEventType(raw.eventType || raw.action);
  const eventLabel =
    EVENT_TYPE_LABELS[normalizedEventType] ||
    raw.eventLabel ||
    raw.eventType ||
    raw.action ||
    'حدث مسجل';

  const moduleKey = String(raw.module || '').toLowerCase();
  const moduleLabel = AUDIT_MODULES[moduleKey] || raw.module || 'عام';

  const resultKey = String(raw.result || '').toUpperCase();
  const resultLabel = AUDIT_RESULTS[resultKey] || raw.result || 'غير محدد';

  const severityKey = String(raw.severity || 'INFO').toUpperCase();
  const severityLabel = AUDIT_SEVERITIES[severityKey] || raw.severity || 'معلومة';

  return {
    id: String(raw.id || raw._id || ''),
    eventNo: raw.eventNo != null ? Number(raw.eventNo) : null,
    eventType: raw.eventType || '',
    eventLabel,
    module: raw.module || '',
    moduleLabel,
    action: raw.action || '',
    actor: mapActorSnapshot(raw.actor),
    entity: mapEntitySnapshot(raw.entity),
    result: resultKey,
    resultLabel,
    severity: severityKey,
    severityLabel,
    occurredAt: raw.occurredAt || null,
    correlationId: raw.correlationId || null,
    requestId: raw.requestId || null,
    changesSafe: raw.changesSafe || null,
    financialContext: raw.financialContext || null,
    inventoryContext: raw.inventoryContext || null,
    metadataSafe: raw.metadataSafe || {},
    reason: raw.reason || null,
    raw
  };
}

export function mapAuditList(items = []) {
  if (!Array.isArray(items)) return [];
  return items.map(mapAuditEvent).filter(Boolean);
}

export function mapOrderAuditEvent(raw = {}) {
  const base = mapAuditEvent(raw);
  const snapshot = raw.entity?.snapshot || raw.metadataSafe?.orderSnapshot || null;
  const financial = raw.financialContext || {};

  return {
    ...base,
    orderNo: raw.orderNo || snapshot?.orderNumber || snapshot?.orderNo || raw.metadataSafe?.orderNo || null,
    orderType: snapshot?.orderType || raw.metadataSafe?.orderType || 'DINE_IN',
    tableNumber: snapshot?.tableNumber || raw.metadataSafe?.tableNumber || null,
    total: financial.total || snapshot?.total || snapshot?.grandTotal || null,
    itemsCount: Array.isArray(snapshot?.items) ? snapshot.items.length : (raw.itemsCount || 0),
    cashierName: base.actor?.name || snapshot?.cashierName || 'غير محدد',
    orderSnapshot: snapshot
  };
}

export function mapOrdersAuditList(items = []) {
  if (!Array.isArray(items)) return [];
  return items.map(mapOrderAuditEvent).filter(Boolean);
}
