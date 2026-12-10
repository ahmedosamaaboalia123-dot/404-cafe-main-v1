import {
  checkpointOutboxDelivery,
  claimOutboxBatch,
  createWorkerId,
  markPublished,
  moveToDeadLetter,
  publishClaimedEvent,
  renewOutboxLease,
  scheduleRetry
} from '../platform/events/outbox-publisher.js';
import { publishRealtimeEvent } from '../modules/realtime/realtime.publisher.js';

const MAX_ATTEMPTS = 10;
const PROCESS_WORKER_ID = createWorkerId('outbox-worker');

export async function tickOutbox(context = {}) {
  const workerId = context.workerId ?? PROCESS_WORKER_ID;
  const claim = context.outboxJobsPort?.claim ?? claimOutboxBatch;
  const batch = await claim({ workerId, limit: 10 }, context);
  const result = { claimed: batch.length, published: 0, retried: 0, dead: 0, ownershipLost: 0 };
  for (const event of batch) {
    const fencedContext = {
      ...context,
      leaseOwner: event.leaseOwner ?? workerId,
      fencingToken: event.fencingToken,
      attempts: event.attempts ?? 1
    };
    try {
      const port = context.outboxJobsPort;
      const checkpoint = port?.checkpoint ?? (!port?.publish && !port?.fanout ? checkpointOutboxDelivery : null);
      if (!event.busDeliveredAt) {
        const publish = port?.publish ?? publishClaimedEvent;
        await publish(event, fencedContext);
        if (checkpoint && !await checkpoint(event._id, 'bus', fencedContext)) {
          result.ownershipLost += 1;
          continue;
        }
      }
      if (!event.realtimeDeliveredAt) {
        const fanout = port?.fanout ?? publishRealtimeEvent;
        if (!port?.fanout) {
          const renewed = await renewOutboxLease(event._id, fencedContext, fencedContext);
          if (!renewed) {
            result.ownershipLost += 1;
            continue;
          }
        }
        await fanout(event.toObject ? event.toObject() : event, fencedContext);
        if (checkpoint && !await checkpoint(event._id, 'realtime', fencedContext)) {
          result.ownershipLost += 1;
          continue;
        }
      }
      const mark = context.outboxJobsPort?.mark ?? markPublished;
      const marked = await mark(event._id, fencedContext);
      if (marked === null) {
        result.ownershipLost += 1;
      } else {
        result.published += 1;
      }
    } catch (error) {
      if (error?.code === 'OUTBOX_OWNERSHIP_LOST' || error?.code === 'OUTBOX_OWNERSHIP_REQUIRED') {
        result.ownershipLost += 1;
        continue;
      }
      if ((event.attempts ?? 0) >= MAX_ATTEMPTS) {
        const bury = context.outboxJobsPort?.bury ?? moveToDeadLetter;
        const buried = await bury(event._id, error, fencedContext);
        if (buried === null) {
          result.ownershipLost += 1;
        } else {
          result.dead += 1;
        }
      } else {
        const retry = context.outboxJobsPort?.retry ?? scheduleRetry;
        const retried = await retry(event._id, error, fencedContext);
        if (retried === null) {
          result.ownershipLost += 1;
        } else {
          result.retried += 1;
        }
      }
    }
  }
  return result;
}
