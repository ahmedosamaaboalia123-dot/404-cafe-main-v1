// Outbox delivery is at-least-once. Remember successful handlers locally so
// a retry of a partially delivered event does not repeat their side effects.
// Persistent consumers still need their own durable idempotency by event ID.
export function createEventBus({ maxRememberedEvents = 10000 } = {}) {
  const handlers = new Map();
  const deliveries = new Map();
  const limit = Number.isSafeInteger(maxRememberedEvents) && maxRememberedEvents > 0
    ? maxRememberedEvents : 10000;

  function trim() {
    for (const [id, state] of deliveries) {
      if (deliveries.size <= limit) break;
      if (state.inFlight === 0) deliveries.delete(id);
    }
  }

  return Object.freeze({
    subscribe(eventType, handler) {
      if (typeof handler !== 'function') throw new TypeError('Event handler must be a function');
      const current = handlers.get(eventType) ?? new Set();
      current.add(handler);
      handlers.set(eventType, current);
      return () => {
        current.delete(handler);
        if (!current.size && handlers.get(eventType) === current) handlers.delete(eventType);
      };
    },
    async publish(event) {
      const uniqueHandlers = new Set([
        ...(handlers.get(event.eventType) ?? []),
        ...(handlers.get('*') ?? [])
      ]);
      const rawId = event._id ?? event.eventId;
      const id = rawId == null ? null : String(rawId);
      let state = id === null ? null : deliveries.get(id);
      if (id !== null && !state) {
        state = { completed: new Set(), pending: new Map(), inFlight: 0 };
        deliveries.set(id, state);
      }
      if (state) state.inFlight += 1;
      try {
        const results = await Promise.allSettled([...uniqueHandlers].map((handler) => {
          if (!state) return Promise.resolve().then(() => handler(event));
          if (state.completed.has(handler)) return Promise.resolve();
          if (state.pending.has(handler)) return state.pending.get(handler);
          const delivery = Promise.resolve().then(() => handler(event)).then((value) => {
            state.completed.add(handler);
            return value;
          }).finally(() => state.pending.delete(handler));
          state.pending.set(handler, delivery);
          return delivery;
        }));
        const failed = results.find((result) => result.status === 'rejected');
        if (failed) throw failed.reason;
      } finally {
        if (state) state.inFlight -= 1;
        trim();
      }
    }
  });
}

export const eventBus = createEventBus();
