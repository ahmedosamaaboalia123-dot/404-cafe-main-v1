import { describe, it, expect, vi } from 'vitest';
import { isEventAllowedForRoom, isRoomAllowed } from '../../src/modules/realtime/realtime.rooms.js';
import { projectRealtimeEnvelope } from '../../src/modules/realtime/realtime.mapper.js';
import { resolveSyncIdentity } from '../../src/modules/realtime/realtime.sync.js';

describe('G12 realtime security', () => {
  it('checks event permissions even when an employee can join the shared room', () => {
    const identity = { kind: 'employee', actorId: 'e1', permissions: ['orders.read'] };
    const payment = { aggregateType: 'OrderPayment', aggregateId: 'p1', payloadSafe: { orderId: 'o1' } };
    expect(isRoomAllowed('admin:orders', identity)).toBe(true);
    expect(isEventAllowedForRoom(payment, 'admin:orders', identity)).toBe(false);
    expect(isEventAllowedForRoom(payment, 'admin:orders', { ...identity, permissions: ['orders.read', 'payments.read'] })).toBe(true);
    expect(isEventAllowedForRoom(payment, 'order:o1', { kind: 'public', rooms: ['order:o1'] })).toBe(false);
  });
  it('denies unrelated employee rooms and unknown wildcard rooms', () => {
    const employee = { kind: 'employee', actorId: 'e1', permissions: ['orders.read'] };
    expect(isRoomAllowed('order:one', employee)).toBe(true);
    for (const room of ['material:one', 'supplier:one', 'table:1', 'employee:e2', 'admin:unknown']) {
      expect(isRoomAllowed(room, employee)).toBe(false);
    }
    expect(isRoomAllowed('aggregate:Unknown:one', { ...employee, permissions: ['*'] })).toBe(false);
  });
  it('restricts public identities to exactly their granted rooms', () => {
    const guest = { kind: 'public', rooms: ['table:7'] };
    expect(isRoomAllowed('table:7', guest)).toBe(true);
    expect(isRoomAllowed('table:8', guest)).toBe(false);
    expect(isRoomAllowed('admin:orders', guest)).toBe(false);
  });
  it('does not expose private payload fields to public consumers', () => {
    const envelope = { eventId: '1', type: 'order.updated', data: {
      orderId: 'one', status: 'READY', phone: 'private', financial: { total: 100 }, requestId: 'internal'
    }, requestId: 'internal' };
    const result = projectRealtimeEnvelope(envelope, { kind: 'public' });
    expect(result.data).toEqual({ orderId: 'one', status: 'READY' });
    expect(result.requestId).toBeNull();
    expect(projectRealtimeEnvelope(envelope, { kind: 'employee' })).toMatchObject({
      data: { orderId: 'one', status: 'READY' }, requestId: null
    });
  });
  it('rejects expired credentials and queries only the requested token scope', async () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const findOne = vi.fn(async () => ({ status: 'ACTIVE', orderId: 'one', readExpiresAt: new Date(now.getTime() - 1) }));
    const req = { get: name => name === 'x-tracking-read-token' ? 'read-token' : undefined };
    const context = { now, syncModels: { CustomerOrderCredential: { findOne } } };
    await expect(resolveSyncIdentity(req, {}, context)).rejects.toMatchObject({ status: 401 });
    expect(findOne).toHaveBeenCalledWith(expect.objectContaining({ trackingReadTokenHash: expect.any(String), readExpiresAt: { $gt: now } }));
    expect(findOne.mock.calls[0][0]).not.toHaveProperty('orderActionTokenHash');
    findOne.mockResolvedValue({ status: 'ACTIVE', orderId: 'one', readExpiresAt: new Date(now.getTime() + 1000) });
    await expect(resolveSyncIdentity(req, {}, context)).resolves.toEqual({ kind: 'public', rooms: ['order:one'] });
  });
});
