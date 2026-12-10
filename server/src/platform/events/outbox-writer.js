import { redactSensitive } from '../observability/redact.js';
import { OutboxEvent } from './outbox-event.model.js';

export async function enqueueDomainEvent(event, context = {}) {
  if (!context.session && context.requireTransaction !== false) {
    throw new Error('Outbox event must be written inside the business transaction');
  }
  if (!Number.isSafeInteger(event.sequence) || event.sequence < 1) {
    throw Object.assign(new Error('Outbox event sequence must be a positive safe integer'), {
      code: 'OUTBOX_SEQUENCE_INVALID'
    });
  }
  const model = context.outboxModel ?? OutboxEvent;
  const { payload, ...eventMetadata } = event;
  const [created] = await model.create(
    [
      {
        ...eventMetadata,
        priority: event.priority ?? (event.eventType?.startsWith('table-service.') ? 10 : 0),
        payloadSafe: redactSensitive(payload),
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: new Date()
      }
    ],
    { session: context.session }
  );
  return created;
}
