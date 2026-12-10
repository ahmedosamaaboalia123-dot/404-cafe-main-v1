import { redactSensitive } from '../observability/redact.js';
import { OutboxEvent } from './outbox-event.model.js';
import { resolvePersistenceContext } from '../database/persistence-context.js';

export async function enqueueDomainEvent(event, context = {}) {
  context = resolvePersistenceContext(context, { required: context.requireTransaction !== false });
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
