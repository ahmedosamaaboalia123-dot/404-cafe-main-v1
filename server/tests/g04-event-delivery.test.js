import { describe, expect, it, vi } from 'vitest';
import { createEventBus } from '../src/platform/events/event-bus.js';
import { tickOutbox } from '../src/jobs/outbox.job.js';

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
