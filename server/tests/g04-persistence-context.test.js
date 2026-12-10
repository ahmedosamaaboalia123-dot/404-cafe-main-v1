import { describe, expect, it, vi } from 'vitest';
import { runWithRequestContext } from '../src/platform/context/request-context.js';
import { writeAudit, writeAuditNonBlocking } from '../src/platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../src/platform/events/outbox-writer.js';
import { nextSequence } from '../src/platform/database/sequence.js';

const event = { aggregateType: 'Order', aggregateId: 'o1', eventType: 'order.updated', payload: {}, sequence: 1 };
const audit = { eventType: 'TEST', category: 'BUSINESS', module: 'orders', action: 'TEST', actor: { type: 'EMPLOYEE', id: 'e1' }, entity: { type: 'Order', id: 'o1' }, result: 'SUCCESS', severity: 'INFO' };
const active = () => ({ inTransaction: () => true });

describe('G04 transaction persistence context', () => {
  it('inherits one session for audit, sequence and outbox', async () => {
    const session = active();
    const create = vi.fn(async (rows) => rows);
    const findOneAndUpdate = vi.fn(async () => ({ value: 1 }));
    await runWithRequestContext({ session, isProtectedMutation: true }, async () => {
      await writeAudit(audit, { auditModel: { create }, sequenceModel: { findOneAndUpdate } });
      await enqueueDomainEvent(event, { outboxModel: { create } });
      await nextSequence('order', { sequenceModel: { findOneAndUpdate } });
    });
    expect(create).toHaveBeenCalledTimes(2);
    for (const [, options] of create.mock.calls) expect(options.session).toBe(session);
    for (const [, , options] of findOneAndUpdate.mock.calls) expect(options.session).toBe(session);
  });

  it('rejects explicit null, conflicting and inactive sessions', async () => {
    const session = active();
    const create = vi.fn();
    await runWithRequestContext({ session }, async () => {
      await expect(enqueueDomainEvent(event, { session: null, outboxModel: { create } })).rejects.toMatchObject({ code: 'PERSISTENCE_TRANSACTION_INVALID' });
      await expect(enqueueDomainEvent(event, { session: active(), outboxModel: { create } })).rejects.toMatchObject({ code: 'PERSISTENCE_TRANSACTION_INVALID' });
    });
    await expect(enqueueDomainEvent(event, { session: { inTransaction: () => false }, outboxModel: { create } })).rejects.toMatchObject({ code: 'PERSISTENCE_TRANSACTION_INVALID' });
    expect(create).not.toHaveBeenCalled();
  });

  it('does not swallow or defer an audit error inside an active transaction', async () => {
    const session = active();
    const execute = vi.fn();
    const create = vi.fn(async () => { throw new Error('audit failure'); });
    await runWithRequestContext({ session }, async () => {
      await expect(writeAudit({ ...audit, eventNo: 1 }, { nonBlocking: true, auditModel: { create }, circuitBreaker: { execute } })).rejects.toThrow('audit failure');
      expect(() => writeAuditNonBlocking(audit)).toThrow('must be awaited');
    });
    expect(execute).not.toHaveBeenCalled();
  });
});
