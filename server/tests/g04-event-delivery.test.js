import { describe, expect, it, vi } from 'vitest';
import { createEventBus } from '../src/platform/events/event-bus.js';
import { tickOutbox } from '../src/jobs/outbox.job.js';
import { computeRetryDelayMs, resolveOutboxRetryPolicy, scheduleRetry } from '../src/platform/events/outbox-publisher.js';
import { loadEnv } from '../src/config/env.js';
import { nextEmployeeEventSequence } from '../src/modules/employees/employee-event-sequence.js';

describe('G04 event delivery retries', () => {
  it('calls each handler once per event, retries failed handlers only', async () => {
    const bus = createEventBus();
    const ok = vi.fn();
    const fail = vi.fn().mockRejectedValueOnce(new Error('temporary')).mockResolvedValue();
    bus.subscribe('test', ok);
    bus.subscribe('*', ok);
    bus.subscribe('test', fail);
    const event = { _id: 'e1', eventType: 'test' };
    await expect(bus.publish(event)).rejects.toThrow('temporary');
    await bus.publish(event);
    expect(ok).toHaveBeenCalledTimes(1);
    expect(fail).toHaveBeenCalledTimes(2);
    await bus.publish({ ...event, _id: 'e2' });
    expect(ok).toHaveBeenCalledTimes(2);
  });
  it('shares simultaneous delivery of the same event', async () => {
    const bus = createEventBus();
    const handler = vi.fn(async () => {});
    bus.subscribe('test', handler);
    const event = { _id: 'e1', eventType: 'test' };
    await Promise.all([bus.publish(event), bus.publish(event)]);
    expect(handler).toHaveBeenCalledTimes(1);
  });
  it('skips previously checkpointed bus delivery on retry', async () => {
    const publish = vi.fn();
    const fanout = vi.fn();
    const checkpoint = vi.fn(async () => ({}));
    const mark = vi.fn(async () => ({}));
    const result = await tickOutbox({ outboxJobsPort: {
      claim: async () => [{ _id: 'e1', leaseOwner: 'w1', fencingToken: 2, busDeliveredAt: new Date() }],
      publish, fanout, checkpoint, mark
    } });
    expect(publish).not.toHaveBeenCalled();
    expect(fanout).toHaveBeenCalledTimes(1);
    expect(checkpoint).toHaveBeenCalledWith('e1', 'realtime', expect.anything());
    expect(result.published).toBe(1);
  });
  it('does not start realtime if the bus checkpoint loses ownership', async () => {
    const fanout = vi.fn();
    const mark = vi.fn();
    const result = await tickOutbox({ outboxJobsPort: {
      claim: async () => [{ _id: 'e1', leaseOwner: 'w1', fencingToken: 2 }],
      publish: async () => {}, checkpoint: async () => null, fanout, mark
    } });
    expect(fanout).not.toHaveBeenCalled();
    expect(mark).not.toHaveBeenCalled();
    expect(result.ownershipLost).toBe(1);
  });
});

describe('G04 lease heartbeat', () => {
  it('does not continue to realtime after a long publish loses its lease', async () => {
    vi.useFakeTimers();
    try {
      let finish;
      const started = new Promise((resolve) => { finish = resolve; });
      const fanout = vi.fn();
      const mark = vi.fn();
      const renew = vi.fn(async () => null);
      const work = tickOutbox({ leaseMs: 300, outboxJobsPort: {
        claim: async () => [{ _id: 'e1', leaseOwner: 'w1', fencingToken: 2 }],
        publish: () => started, fanout, mark, renew
      } });
      await vi.advanceTimersByTimeAsync(100);
      expect(renew).toHaveBeenCalled();
      finish();
      const result = await work;
      expect(result.ownershipLost).toBe(1);
      expect(fanout).not.toHaveBeenCalled();
      expect(mark).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('G04 retry policy', () => {
  it('loads safe defaults and supports deployment-specific retry settings', () => {
    const defaults = loadEnv({ MONGODB_URI: 'mongodb://localhost/test' });
    expect(defaults.outboxRetry).toEqual(resolveOutboxRetryPolicy());
    const config = loadEnv({ MONGODB_URI: 'mongodb://localhost/test', OUTBOX_MAX_ATTEMPTS: '3', OUTBOX_RETRY_BASE_MS: '200', OUTBOX_RETRY_MAX_MS: '1000', OUTBOX_RETRY_JITTER_MS: '0' });
    expect(config.outboxRetry.maxAttempts).toBe(3);
    expect(computeRetryDelayMs(1, config.outboxRetry)).toBe(200);
    expect(computeRetryDelayMs(8, config.outboxRetry)).toBe(1000);
    expect(() => loadEnv({ MONGODB_URI: 'mongodb://localhost/test', OUTBOX_RETRY_BASE_MS: '5000', OUTBOX_RETRY_MAX_MS: '1000' })).toThrow('outbox retry cap');
  });
  it('dead-letters at the configured attempt limit', async () => {
    const bury = vi.fn(async () => ({}));
    const retry = vi.fn();
    const result = await tickOutbox({ retryPolicy: { maxAttempts: 2 }, outboxJobsPort: {
      claim: async () => [{ _id: 'e1', attempts: 2, leaseOwner: 'w1', fencingToken: 2 }],
      publish: async () => { throw new Error('unavailable'); },
      fanout: vi.fn(), bury, retry
    } });
    expect(result.dead).toBe(1);
    expect(bury).toHaveBeenCalledTimes(1);
    expect(retry).not.toHaveBeenCalled();
  });
  it('schedules bounded retries on the same clock and fenced owner', async () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const findOneAndUpdate = vi.fn(async () => ({}));
    const context = { now, attempts: 3, leaseOwner: 'w1', fencingToken: 2, outboxModel: { findOneAndUpdate }, retryPolicy: { baseMs: 200, maxMs: 500, jitterMs: 0 } };
    await scheduleRetry('e1', new Error('temporary'), context);
    expect(findOneAndUpdate).toHaveBeenCalledWith(expect.objectContaining({ leaseUntil: { $gt: now }, fencingToken: 2 }), { $set: expect.objectContaining({ nextAttemptAt: new Date(now.getTime() + 500) }) }, { new: true });
  });
});

describe('G04 completion update and shared entity sequences', () => {
  it('reclaims a delivered event after mark failure without republishing or dead-lettering', async () => {
    let row = { _id: 'e1', attempts: 10, leaseOwner: 'w1', fencingToken: 1 };
    const publish = vi.fn();
    const fanout = vi.fn();
    const bury = vi.fn();
    const retry = vi.fn(async () => ({}));
    const mark = vi.fn().mockRejectedValueOnce(new Error('mark unavailable')).mockResolvedValueOnce({});
    const checkpoint = vi.fn(async (_id, phase) => {
      row = { ...row, [phase === 'bus' ? 'busDeliveredAt' : 'realtimeDeliveredAt']: new Date() };
      return row;
    });
    const ports = { claim: async () => [row], publish, fanout, checkpoint, mark, retry, bury };
    expect((await tickOutbox({ outboxJobsPort: ports })).retried).toBe(1);
    row = { ...row, attempts: 11, fencingToken: 2, leaseOwner: 'w2' };
    expect((await tickOutbox({ outboxJobsPort: ports })).published).toBe(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(fanout).toHaveBeenCalledTimes(1);
    expect(mark).toHaveBeenCalledTimes(2);
    expect(bury).not.toHaveBeenCalled();
  });
  it('allocates a monotonic sequence across employee permissions and updates', () => {
    const employee = { eventSequence: 5, permissionsVersion: 8, __v: 2 };
    employee.eventSequence = nextEmployeeEventSequence(employee);
    expect(employee.eventSequence).toBe(9);
    employee.permissionsVersion += 1;
    employee.eventSequence = nextEmployeeEventSequence(employee);
    expect(employee.eventSequence).toBe(10);
    expect(nextEmployeeEventSequence(employee, 20)).toBe(21);
    expect(() => nextEmployeeEventSequence({ eventSequence: NaN })).toThrow('Invalid employee event sequence');
  });
});
