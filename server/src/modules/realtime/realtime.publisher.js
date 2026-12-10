import { mapRealtimePayload } from './realtime.mapper.js';
import { resolveEventRooms } from './realtime.rooms.js';
import { createEventBus } from '../../platform/events/event-bus.js';

let bus = createEventBus();
const subscribers = new Set();

export function subscribeRealtime(handler) {
  subscribers.add(handler);
  const unsubscribe = bus.subscribe('realtime', handler);
  return () => {
    subscribers.delete(handler);
    unsubscribe();
  };
}

export function clearRealtimeSubscribers() {
  subscribers.clear();
  bus = createEventBus();
}

export async function publishRealtimeEvent(outboxEvent, context = {}) {
  const emit = context.realtimeTransport?.emit ?? fanOut;
  const rooms = resolveEventRooms(outboxEvent);
  const envelope = mapRealtimePayload(outboxEvent);
  const delivered = await emit({ rooms, envelope });
  return { rooms, envelope, delivered };
}

async function fanOut({ rooms, envelope }) {
  await bus.publish({ eventType: 'realtime', _id: envelope.eventId, rooms, envelope });
  return subscribers.size;
}
