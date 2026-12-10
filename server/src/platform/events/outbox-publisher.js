import crypto from 'node:crypto';
import os from 'node:os';
import { redactSensitive } from '../observability/redact.js';
import { OutboxEvent } from './outbox-event.model.js';
import { eventBus } from './event-bus.js';

const BASE_RETRY_DELAY_MS = 5_000;
const MAX_RETRY_DELAY_MS = 300_000;

export function createWorkerId(prefix = 'outbox-worker') {
  return `${prefix}:${os.hostname()}:${process.pid}:${crypto.randomUUID()}`;
}

export function computeRetryDelayMs(attempts = 1, { baseMs = BASE_RETRY_DELAY_MS, maxMs = MAX_RETRY_DELAY_MS, jitterMs = 1_000 } = {}) {
  const safeAttempt = Math.max(1, Number(attempts) || 1);
  const exp = Math.min(baseMs * Math.pow(2, safeAttempt - 1), maxMs);
  const jitter = jitterMs > 0 ? Math.floor(Math.random() * jitterMs) : 0;
  return Math.min(exp + jitter, maxMs);
}

function buildOwnershipFilter(eventId, context = {}) {
  if (typeof context.leaseOwner !== 'string' || !context.leaseOwner.trim() ||
      !Number.isSafeInteger(context.fencingToken) || context.fencingToken < 1) {
    throw Object.assign(new Error('Outbox lease ownership is required'), {
      code: 'OUTBOX_OWNERSHIP_REQUIRED'
    });
  }
  return {
    _id: eventId,
    status: 'PROCESSING',
    leaseOwner: context.leaseOwner,
    fencingToken: context.fencingToken,
    leaseUntil: { $gt: context.now ?? new Date() }
  };
}

export async function claimOutboxBatch({ workerId, limit = 10, leaseMs = 30_000 }, context = {}) {
  const model = context.outboxModel ?? OutboxEvent;
  const effectiveWorkerId = workerId || createWorkerId('outbox-worker');
  const now = context.now ?? new Date();
  const safeLimit = Math.min(Math.max(1, Math.floor(Number(limit) || 10)), 50);
  leaseMs = Number.isFinite(leaseMs) && leaseMs >= 100 ? leaseMs : 30_000;
  const eligibilityFilter = {
    status: { $in: ['PENDING', 'PROCESSING'] },
    nextAttemptAt: { $lte: now },
    $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }]
  };

  // Select the oldest unfinished event per aggregate BEFORE testing eligibility.
  // A delayed retry or live lease must block later events for the same aggregate.
  // DEAD is terminal and permits later sequences; clients must reconcile gaps.
  const candidates = await model.aggregate([
    { $match: { status: { $in: ['PENDING', 'PROCESSING'] } } },
    { $sort: { aggregateType: 1, aggregateId: 1, sequence: 1 } },
    { $group: {
      _id: { aggregateType: '$aggregateType', aggregateId: '$aggregateId' },
      head: { $first: '$ROOT' }
    } },
    { $replaceRoot: { newRoot: '$head' } },
    { $match: eligibilityFilter },
    { $sort: { priority: -1, createdAt: 1, _id: 1 } },
    { $limit: safeLimit }
  ]).allowDiskUse(true);

  const claimed = [];
  for (const candidate of candidates) {
    const event = await model.findOneAndUpdate(
      {
        _id: candidate._id,
        ...eligibilityFilter
      },
      {
        $set: {
          status: 'PROCESSING',
          leaseOwner: effectiveWorkerId,
          leaseUntil: new Date(now.getTime() + leaseMs)
        },
        $inc: { attempts: 1, fencingToken: 1 }
      },
      { new: true }
    );
    if (event) claimed.push(event);
  }
  return claimed;
}

export async function renewOutboxLease(
  eventId,
  { leaseOwner, fencingToken, leaseMs = 30_000 } = {},
  context = {}
) {
  const model = context.outboxModel ?? OutboxEvent;
  const now = context.now ?? new Date();
  return model.findOneAndUpdate(
    buildOwnershipFilter(eventId, { leaseOwner, fencingToken, now }),
    {
      $set: {
        leaseUntil: new Date(now.getTime() + leaseMs)
      }
    },
    { new: true }
  );
}

export async function publishClaimedEvent(event, context = {}) {
  const renewed = await renewOutboxLease(event._id, context, context);
  if (!renewed) {
    throw Object.assign(new Error('Outbox lease ownership lost before publishing'), {
      code: 'OUTBOX_OWNERSHIP_LOST'
    });
  }
  const bus = context.eventBus ?? eventBus;
  await bus.publish(event.toObject ? event.toObject() : event);
}

// Checkpoint each completed delivery phase under the same live lease.
export async function checkpointOutboxDelivery(eventId, phase, context = {}) {
  const field = { bus: 'busDeliveredAt', realtime: 'realtimeDeliveredAt' }[phase];
  if (phase !== 'bus' && phase !== 'realtime') throw new Error('Invalid outbox delivery phase');
  const model = context.outboxModel ?? OutboxEvent;
  return model.findOneAndUpdate(
    buildOwnershipFilter(eventId, context),
    { $set: { [field]: new Date() } },
    { new: true }
  );
}

export async function markPublished(eventId, context = {}) {
  const model = context.outboxModel ?? OutboxEvent;
  return model.findOneAndUpdate(
    buildOwnershipFilter(eventId, context),
    { $set: { status: 'PUBLISHED', publishedAt: new Date(), leaseOwner: null, leaseUntil: null } },
    { new: true }
  );
}

export async function scheduleRetry(eventId, error, context = {}) {
  const model = context.outboxModel ?? OutboxEvent;
  const delayMs =
    context.delayMs !== undefined
      ? context.delayMs
      : computeRetryDelayMs(context.attempts ?? 1);
  return model.findOneAndUpdate(
    buildOwnershipFilter(eventId, context),
    {
      $set: {
        status: 'PENDING',
        nextAttemptAt: new Date(Date.now() + delayMs),
        leaseOwner: null,
        leaseUntil: null,
        lastErrorSafe: redactSensitive({ message: error?.message, code: error?.code })
      }
    },
    { new: true }
  );
}

export async function moveToDeadLetter(eventId, error, context = {}) {
  const model = context.outboxModel ?? OutboxEvent;
  const updated = await model.findOneAndUpdate(
    buildOwnershipFilter(eventId, context),
    {
      $set: {
        status: 'DEAD',
        leaseOwner: null,
        leaseUntil: null,
        lastErrorSafe: redactSensitive({ message: error?.message, code: error?.code })
      }
    },
    { new: true }
  );

  if (!updated) {
    return null;
  }

  // EMP-S12: Immediate dead-letter alert to event bus and system monitors
  console.error(`[OUTBOX_DEAD_LETTER_ALERT] Event ${eventId} moved to DEAD-LETTER queue: ${error?.message}`);
  const bus = context.eventBus ?? eventBus;
  try {
    await bus.publish({
      eventType: 'system.outbox_dead_letter',
      type: 'system.outbox_dead_letter',
      payload: {
        eventId: String(eventId),
        error: error?.message,
        code: error?.code,
        occurredAt: new Date()
      }
    });
  } catch (err) {
    console.error(`[OUTBOX_ALERT_FAIL] Could not publish dead-letter alert:`, err.message);
  }

  return updated;
}
