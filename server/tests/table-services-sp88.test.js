import { describe, expect, it, vi } from 'vitest';
import { createRateLimiter } from '../src/platform/http/rate-limit.middleware.js';
import { enqueueDomainEvent } from '../src/platform/events/outbox-writer.js';
import { claimOutboxBatch } from '../src/platform/events/outbox-publisher.js';
import { getServicesScreen } from '../src/modules/table-services/table-services.queries.js';
import { TableServiceStatusEvent } from '../src/modules/table-services/table-services.models.js';

describe('SP-88 Table Services & Outbox Hardening', () => {
  it('TSV-S13: createRateLimiter blocks excessive guest calls with 429 RATE_LIMITED', () => {
    const limiter = createRateLimiter({
      windowMs: 60_000,
      max: 2,
      keyGenerator: (req) => req.ip
    });

    const next = vi.fn();
    limiter({ ip: '10.0.0.1' }, {}, next);
    limiter({ ip: '10.0.0.1' }, {}, next);
    limiter({ ip: '10.0.0.1' }, {}, next);

    expect(next).toHaveBeenCalledTimes(3);
    expect(next.mock.calls[0][0]).toBeUndefined();
    expect(next.mock.calls[1][0]).toBeUndefined();
    const err = next.mock.calls[2][0];
    expect(err).toBeTruthy();
    expect(err.status).toBe(429);
    expect(err.code).toBe('RATE_LIMITED');
  });

  it('TSV-S14: Outbox prioritizes table-service.* events and sorts by priority descending', async () => {
    const outboxModel = {
      create: vi.fn(async ([doc]) => [doc])
    };
    await enqueueDomainEvent(
      {
        aggregateType: 'TableServiceRequest',
        aggregateId: '1',
        eventType: 'table-service.created',
        sequence: 1,
        payload: { tableNumber: 2 }
      },
      { session: {}, outboxModel }
    );
    await enqueueDomainEvent(
      {
        aggregateType: 'Order',
        aggregateId: '2',
        eventType: 'order.closed',
        sequence: 1,
        payload: {}
      },
      { session: {}, outboxModel }
    );

    expect(outboxModel.create.mock.calls[0][0][0].priority).toBe(10);
    expect(outboxModel.create.mock.calls[1][0][0].priority).toBe(0);

    const aggregateSpy = vi.fn(() => ({ allowDiskUse: async () => [] }));
    await claimOutboxBatch(
      { workerId: 'w1', limit: 10 },
      {
        outboxModel: {
          aggregate: aggregateSpy,
          findOneAndUpdate: vi.fn()
        }
      }
    );
    const pipeline = aggregateSpy.mock.calls[0][0];
    expect(pipeline).toContainEqual({ $sort: { priority: -1, createdAt: 1, _id: 1 } });
    expect(pipeline[1].$setWindowFields.sortBy).toEqual({ sequence: 1 });
    expect(pipeline[2]).toEqual({ $match: { aggregateQueuePosition: 1 } });
    expect(pipeline[3].$match.nextAttemptAt).toBeDefined();
  });

  it('TSV-D03: getServicesScreen bounds historical aggregation with requestedAt window and $limit', async () => {
    const aggregateSpy = vi.fn(async () => [{ avgDuration: 90 }]);
    const chain = {
      sort: () => chain,
      skip: () => chain,
      limit: () => chain,
      lean: async () => []
    };
    const res = await getServicesScreen(
      {},
      {
        tableServiceModels: {
          TableServiceRequest: {
            find: () => chain,
            countDocuments: async () => 0,
            aggregate: aggregateSpy
          }
        }
      }
    );

    expect(res.summary.averageResponseSeconds).toBe(90);
    const pipeline = aggregateSpy.mock.calls[0][0];
    expect(pipeline[0].$match.requestedAt.$gte).toBeInstanceOf(Date);
    expect(pipeline.some((stage) => stage.$limit === 1000)).toBe(true);
  });

  it('TSV-D20: TableServiceStatusEvent defines 90-day TTL index', () => {
    const indexes = TableServiceStatusEvent.schema.indexes();
    const ttlIndex = indexes.find(
      ([keys, opts]) => keys.createdAt === 1 && opts?.name === 'idx_service_status_event_ttl'
    );
    expect(ttlIndex).toBeTruthy();
    expect(ttlIndex[1].expireAfterSeconds).toBe(7776000);
  });
});
