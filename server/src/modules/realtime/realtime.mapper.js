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

/** Public realtime messages are invalidation signals, not private domain DTOs. */
export function projectRealtimeEnvelope(envelope, identity) {
  if (identity?.kind === 'employee') return envelope;
  if (identity?.kind !== 'public') return null;
  const data = {};
  for (const key of ['orderId', 'tableNumber', 'status', 'paymentStatus']) {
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
