import {
  checkpointOutboxDelivery,
  claimOutboxBatch,
  createWorkerId,
  markPublished,
  moveToDeadLetter,
  publishClaimedEvent,
  renewOutboxLease,
  resolveOutboxRetryPolicy,
  scheduleRetry
} from '../platform/events/outbox-publisher.js';
import { publishRealtimeEvent } from '../modules/realtime/realtime.publisher.js';

const PROCESS_WORKER_ID = createWorkerId('outbox-worker');
const DEFAULT_LEASE_MS = 30_000;

function startLeaseHeartbeat(event, context) {
  const renew = context.outboxJobsPort?.renew ?? (!context.outboxJobsPort?.claim ? renewOutboxLease : null);
  let timer = null;
  let pending = null;
  let lost = false;
  const leaseMs = context.leaseMs;
  const stopTimer = () => { if (timer) clearInterval(timer); timer = null; };
  if (renew) {
    timer = setInterval(() => {
      if (pending || lost) return;
      pending = Promise.resolve().then(() => renew(event._id, context, context))
        .then((updated) => { if (!updated) lost = true; })
        .catch(() => { lost = true; })
        .finally(() => { pending = null; if (lost) stopTimer(); });
    }, Math.max(20, Math.floor(leaseMs / 3)));
    timer.unref?.();
  }
  return {
    assertOwned() {
      if (lost) throw Object.assign(new Error('Outbox lease renewal failed'), { code: 'OUTBOX_OWNERSHIP_LOST' });
    },
    async stop() {
      stopTimer();
      if (pending) await pending;
    }
  };
}

export async function tickOutbox(context = {}) {
  const retryPolicy = resolveOutboxRetryPolicy(context.retryPolicy);
  const workerId = context.workerId ?? PROCESS_WORKER_ID;
  const claim = context.outboxJobsPort?.claim ?? claimOutboxBatch;
  const leaseMs = Number.isFinite(context.leaseMs) && context.leaseMs >= 100 ? context.leaseMs : DEFAULT_LEASE_MS;
  const result = { claimed: 0, published: 0, retried: 0, dead: 0, ownershipLost: 0 };
  // Claim lazily in production; do not burn leases on events waiting behind slow handlers.
  async function* claimedEvents() {
    if (context.signal?.aborted) return;
    if (context.outboxJobsPort?.claim) {
      yield* await claim({ workerId, limit: 10, leaseMs }, context);
      return;
    }
    for (let i = 0; i < 10; i += 1) {
      if (context.signal?.aborted) return;
      const [event] = await claim({ workerId, limit: 1, leaseMs }, context);
      if (!event) return;
      yield event;
    }
  }
  for await (const event of claimedEvents()) {
    result.claimed += 1;
    const fencedContext = {
      ...context,
      leaseOwner: event.leaseOwner ?? workerId,
      fencingToken: event.fencingToken,
      attempts: event.attempts ?? 1,
      retryPolicy,
      leaseMs
    };
    const heartbeat = startLeaseHeartbeat(event, fencedContext);
    let deliveryComplete = Boolean(event.busDeliveredAt && event.realtimeDeliveredAt);
    try {
      const port = context.outboxJobsPort;
      const checkpoint = port?.checkpoint ?? (!port?.publish && !port?.fanout ? checkpointOutboxDelivery : null);
      if (!event.busDeliveredAt) {
        const publish = port?.publish ?? publishClaimedEvent;
        await publish(event, fencedContext);
        heartbeat.assertOwned();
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
        heartbeat.assertOwned();
        await fanout(event.toObject ? event.toObject() : event, fencedContext);
        heartbeat.assertOwned();
        if (checkpoint && !await checkpoint(event._id, 'realtime', fencedContext)) {
          result.ownershipLost += 1;
          continue;
        }
      }
      // A failure to finalize an already delivered event is a persistence
      // failure, not an exhausted delivery. Retry finalization without replay.
      deliveryComplete = true;
      await heartbeat.stop();
      heartbeat.assertOwned();
      const mark = context.outboxJobsPort?.mark ?? markPublished;
      const marked = await mark(event._id, fencedContext);
      if (marked === null) {
        result.ownershipLost += 1;
      } else {
        result.published += 1;
      }
    } catch (error) {
      await heartbeat.stop();
      try {
        heartbeat.assertOwned();
      } catch {
        result.ownershipLost += 1;
        continue;
      }
      if (error?.code === 'OUTBOX_OWNERSHIP_LOST' || error?.code === 'OUTBOX_OWNERSHIP_REQUIRED') {
        result.ownershipLost += 1;
        continue;
      }
      if (!deliveryComplete && (event.attempts ?? 0) >= retryPolicy.maxAttempts) {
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
    } finally {
      await heartbeat.stop();
    }
  }
  return result;
}
