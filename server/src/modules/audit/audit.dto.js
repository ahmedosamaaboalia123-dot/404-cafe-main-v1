import { getEventLabel, getModuleLabel } from './action-dictionary.js';

/**
 * AUD-C03: Centralized Audit Data Transfer Objects (DTOs)
 * Guarantees schema isolation, strips internal Mongoose mechanics,
 * and formats human-readable labels for client consumption.
 */

export function auditListItemDto(event = {}) {
  const eventType = event.eventType || '';
  const action = event.action || getEventLabel(eventType);
  const module = event.module || 'SYSTEM';

  return {
    id: event._id ? String(event._id) : (event.id ? String(event.id) : ''),
    eventNo: event.eventNo ?? null,
    eventType,
    eventLabel: getEventLabel(eventType, action),
    module,
    moduleLabel: getModuleLabel(module),
    action,
    actor: event.actor || null,
    entity: event.entity || null,
    result: event.result || 'SUCCESS',
    severity: event.severity || 'INFO',
    occurredAt: event.occurredAt || null,
    correlationId: event.correlationId ?? null
  };
}

export function auditDetailsDto(event = {}) {
  const base = auditListItemDto(event);

  return {
    ...base,
    metadataSafe: event.metadataSafe || {},
    changesSafe: event.changesSafe || null,
    requestId: event.requestId ?? null,
    device: event.metadataSafe?.device || null
  };
}

export function orderAuditListItemDto(event = {}) {
  const base = auditListItemDto(event);
  const snapshot = event.entity?.snapshot || {};

  return {
    ...base,
    orderId: event.entity?.id || snapshot.orderId || null,
    orderNo: snapshot.orderNo ?? event.metadataSafe?.orderNo ?? null,
    orderType: snapshot.orderType || null,
    table: snapshot.table || null,
    customer: snapshot.customer || null,
    total: snapshot.financials?.total ?? event.metadataSafe?.initialTotal ?? event.metadataSafe?.newTotal ?? 0,
    itemsCount: snapshot.items?.length ?? event.metadataSafe?.itemsCount ?? 0,
    paymentMethod: snapshot.paymentMethod || event.metadataSafe?.paymentMethod || null
  };
}
