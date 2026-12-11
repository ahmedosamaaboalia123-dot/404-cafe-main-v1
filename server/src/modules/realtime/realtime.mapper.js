export function mapRealtimePayload(outboxEvent) {
  return {
    eventId: String(outboxEvent._id),
    type: outboxEvent.eventType,
    aggregateType: outboxEvent.aggregateType,
    aggregateId: String(outboxEvent.aggregateId),
    sequence: outboxEvent.sequence,
    occurredAt: outboxEvent.createdAt,
    data: outboxEvent.payloadSafe ?? {},
    requestId: outboxEvent.payloadSafe?.requestId ?? null
  };
}

const PUBLIC_FIELDS = ['orderId', 'tableNumber', 'status', 'paymentStatus'];
const EMPLOYEE_FIELDS = [...PUBLIC_FIELDS, 'materialId', 'supplierId', 'guestSessionId', 'tableNumberSnapshot', 'type'];

/** Realtime messages invalidate views; domain details are fetched through authorized APIs. */
export function projectRealtimeEnvelope(envelope, identity) {
  if (identity?.kind !== 'employee' && identity?.kind !== 'public') return null;
  const data = {};
  const fields = identity.kind === 'employee' ? EMPLOYEE_FIELDS : PUBLIC_FIELDS;
  for (const key of fields) {
    const value = envelope.data?.[key];
    if (typeof value === 'string' || typeof value === 'number') data[key] = value;
  }
  return {
    eventId: envelope.eventId,
    type: envelope.type,
    aggregateType: envelope.aggregateType,
    aggregateId: envelope.aggregateId,
    sequence: envelope.sequence,
    occurredAt: envelope.occurredAt,
    data,
    requestId: null
  };
}
