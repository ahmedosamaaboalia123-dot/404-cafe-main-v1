// A durable event counter is independent of OCC and permission-cache versions.
export function nextEmployeeEventSequence(entity, legacySequence = 0) {
  const values = [entity.eventSequence ?? 0, legacySequence, (entity.__v ?? entity.version ?? 0) + 1, entity.permissionsVersion ?? 0];
  if (values.some(value => !Number.isSafeInteger(value) || value < 0)) {
    throw Object.assign(new Error('Invalid employee event sequence'), { code: 'OUTBOX_SEQUENCE_INVALID' });
  }
  const next = Math.max(...values) + 1;
  if (!Number.isSafeInteger(next)) throw Object.assign(new Error('Employee sequence exhausted'), { code: 'OUTBOX_SEQUENCE_INVALID' });
  return next;
}
