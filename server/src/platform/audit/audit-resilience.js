import { AuditEvent } from './audit-event.model.js';

/**
 * AUD-D17: In-Memory Resilience Queue & Circuit Breaker
 * Temporarily buffers audit events during transient database dropouts or extreme network spikes,
 * and drains them safely once database connectivity recovers.
 */

const MAX_BUFFER_CAPACITY = 1000;
const memoryBuffer = [];

export function bufferAuditRecord(event) {
  if (!event || typeof event !== 'object') return false;

  if (memoryBuffer.length >= MAX_BUFFER_CAPACITY) {
    // Drop oldest to prevent unbounded memory leaks (FIFO Ring Buffer)
    memoryBuffer.shift();
    console.warn(`[AuditResilience] Buffer capacity reached (${MAX_BUFFER_CAPACITY}). Oldest event evicted.`);
  }

  memoryBuffer.push({
    event,
    bufferedAt: new Date()
  });

  return true;
}

export function getAuditBufferStats() {
  return {
    queueLength: memoryBuffer.length,
    maxCapacity: MAX_BUFFER_CAPACITY,
    oldestBufferedAt: memoryBuffer[0]?.bufferedAt || null,
    newestBufferedAt: memoryBuffer[memoryBuffer.length - 1]?.bufferedAt || null
  };
}

export async function flushAuditBuffer(context = {}) {
  if (memoryBuffer.length === 0) return { flushedCount: 0, remainingCount: 0 };

  const model = context.auditModel ?? AuditEvent;
  const toFlush = memoryBuffer.splice(0, memoryBuffer.length);

  try {
    const rawEvents = toFlush.map((entry) => entry.event);
    await model.insertMany(rawEvents, { ordered: false, session: context.session || null });
    return {
      flushedCount: toFlush.length,
      remainingCount: memoryBuffer.length
    };
  } catch (err) {
    console.error('[AuditResilience] Failed to flush audit buffer to database:', err.message);
    // Restore events that failed to write back into the buffer
    memoryBuffer.unshift(...toFlush.slice(0, MAX_BUFFER_CAPACITY - memoryBuffer.length));
    return {
      flushedCount: 0,
      remainingCount: memoryBuffer.length,
      error: err.message
    };
  }
}

export function clearAuditBuffer() {
  const count = memoryBuffer.length;
  memoryBuffer.length = 0;
  return count;
}
