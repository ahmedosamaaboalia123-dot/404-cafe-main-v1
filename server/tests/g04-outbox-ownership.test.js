import { describe, expect, it, vi } from 'vitest';
import { enqueueDomainEvent } from '../src/platform/events/outbox-writer.js';
import { markPublished, moveToDeadLetter, publishClaimedEvent, renewOutboxLease, scheduleRetry } from '../src/platform/events/outbox-publisher.js';

describe('G04 outbox ownership', () => {
  it('requires a valid owner and fencing token for every state transition', async () => {
    const findOneAndUpdate = vi.fn();
    const ctx = { outboxModel: { findOneAndUpdate } };
    await expect(markPublished('e1', ctx)).rejects.toMatchObject({ code: 'OUTBOX_OWNERSHIP_REQUIRED' });
    await expect(scheduleRetry('e1', new Error('retry'), { ...ctx, leaseOwner: 'worker' })).rejects.toMatchObject({ code: 'OUTBOX_OWNERSHIP_REQUIRED' });
    await expect(moveToDeadLetter('e1', new Error('dead'), { ...ctx, fencingToken: 1 })).rejects.toMatchObject({ code: 'OUTBOX_OWNERSHIP_REQUIRED' });
    await expect(renewOutboxLease('e1', { leaseOwner: 'worker', fencingToken: 0 }, ctx)).rejects.toMatchObject({ code: 'OUTBOX_OWNERSHIP_REQUIRED' });
    expect(findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects expired leases and prevents stale workers from publishing', async () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const findOneAndUpdate = vi.fn(async () => null);
    const publish = vi.fn();
    const ctx = { now, leaseOwner: 'worker', fencingToken: 3, outboxModel: { findOneAndUpdate }, eventBus: { publish } };
    await expect(publishClaimedEvent({ _id: 'e1', eventType: 'test' }, ctx)).rejects.toMatchObject({ code: 'OUTBOX_OWNERSHIP_LOST' });
    expect(publish).not.toHaveBeenCalled();
    expect(findOneAndUpdate.mock.calls[0][0]).toEqual({
      _id: 'e1', status: 'PROCESSING', leaseOwner: 'worker', fencingToken: 3, leaseUntil: { $gt: now }
    });
    await expect(markPublished('e1', ctx)).resolves.toBeNull();
    expect(findOneAndUpdate.mock.calls[1][0].leaseUntil).toEqual({ $gt: now });
  });
});

describe('G04 outbox sequence contract', () => {
  it.each([undefined, null, 0, -1, 1.5, '1', NaN, Infinity])('rejects invalid sequence %s before persistence', async (sequence) => {
    const create = vi.fn();
    await expect(enqueueDomainEvent({
      aggregateType: 'Order', aggregateId: 'o1', eventType: 'order.updated', payload: {}, sequence
    }, { session: {}, outboxModel: { create } })).rejects.toMatchObject({ code: 'OUTBOX_SEQUENCE_INVALID' });
    expect(create).not.toHaveBeenCalled();
  });
  it('persists valid sequence on the provided session', async () => {
    const session = {};
    const create = vi.fn(async (rows) => rows);
    await enqueueDomainEvent({ aggregateType: 'Order', aggregateId: 'o1', eventType: 'order.updated', payload: {}, sequence: 2 }, { session, outboxModel: { create } });
    expect(create).toHaveBeenCalledWith([expect.objectContaining({ sequence: 2 })], { session });
  });
});
