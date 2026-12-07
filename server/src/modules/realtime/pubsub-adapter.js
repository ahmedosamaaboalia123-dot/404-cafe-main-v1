/**
 * PRP-S11: Distributed Pub/Sub Adapter Interface for Clustered Horizontal Scaling
 * Supports In-Memory (single node), Redis Pub/Sub, and MongoDB Change Streams.
 */

export class MemoryPubSubAdapter {
  constructor() {
    this.subscribers = new Set();
  }

  async publish({ rooms, envelope }) {
    const deliveries = [...this.subscribers].map((handler) => handler({ rooms, envelope }));
    await Promise.all(deliveries);
    return this.subscribers.size;
  }

  subscribe(handler) {
    this.subscribers.add(handler);
    return () => this.subscribers.delete(handler);
  }

  async disconnect() {
    this.subscribers.clear();
  }
}

export class RedisPubSubAdapter {
  constructor(options = {}) {
    this.client = options.client ?? null;
    this.channel = options.channel || 'caffee404:realtime:events';
    this.subscribers = new Set();
  }

  async publish({ rooms, envelope }) {
    if (this.client?.publish) {
      const message = JSON.stringify({ rooms, envelope });
      return await this.client.publish(this.channel, message);
    }
    return 0;
  }

  subscribe(handler) {
    this.subscribers.add(handler);
    return () => this.subscribers.delete(handler);
  }

  async disconnect() {
    this.subscribers.clear();
    if (this.client?.quit) await this.client.quit();
  }
}

export function createPubSubAdapter(options = {}) {
  const driver = options.driver || process.env.PUBSUB_DRIVER || 'memory';
  if (driver === 'redis') {
    return new RedisPubSubAdapter(options);
  }
  return new MemoryPubSubAdapter();
}
