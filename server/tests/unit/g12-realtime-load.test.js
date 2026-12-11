import { performance } from 'node:perf_hooks';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { attachSocketTransport } from '../../src/modules/realtime/socket-transport.js';
import { clearRealtimeSubscribers, publishRealtimeEvent } from '../../src/modules/realtime/realtime.publisher.js';

describe('G12 simulated realtime load', () => {
  for (const connections of [50, 100, 500]) {
    it(`bounds authentication for ${connections} concurrent sockets and repeated publications`, async () => {
      clearRealtimeSubscribers();
      const handlers = {};
      const io = {
        use(handler) { this.authenticate = handler; },
        on(name, handler) { handlers[name] = handler; },
        async close() {}
      };
      let activeChecks = 0;
      let maxChecks = 0;
      const deliveries = [];
      const transport = attachSocketTransport({}, {
        serviceContext: { guestResolver: async () => {
          activeChecks += 1;
          maxChecks = Math.max(maxChecks, activeChecks);
          await new Promise(resolve => setTimeout(resolve, 1));
          activeChecks -= 1;
          return { _id: 'guest-1', tableNumber: 7 };
        } }
      }, () => io);
      try {
        const sockets = Array.from({ length: connections }, (_, index) => {
          const listeners = {};
          return {
            id: `socket-${index}`,
            handshake: { auth: { tableToken: 'valid-guest-token' } },
            data: {},
            on(name, handler) { listeners[name] = handler; },
            join: async () => {},
            leave: async () => {},
            disconnect() {},
            emit(name, event) { if (name === 'event') deliveries.push({ id: this.id, eventId: event.eventId, at: performance.now() }); },
            listeners
          };
        });
        await Promise.all(sockets.map(socket => new Promise((resolve, reject) =>
          io.authenticate(socket, error => error ? reject(error) : resolve())
        )));
        await Promise.all(sockets.map(socket => {
          handlers.connection(socket);
          return new Promise(resolve => socket.listeners.subscribe(['table:7'], resolve));
        }));
        const started = performance.now();
        const cpuBefore = process.cpuUsage();
        const heapBefore = process.memoryUsage().heapUsed;
        for (let index = 0; index < 3; index += 1) {
          await publishRealtimeEvent({
            _id: new mongoose.Types.ObjectId(), aggregateType: 'Table', aggregateId: 'table-7',
            eventType: 'table.updated', sequence: index + 1, createdAt: new Date(),
            payloadSafe: { tableNumber: 7 }
          });
        }
        const elapsed = performance.now() - started;
        const latencies = deliveries.map(row => row.at - started).sort((a, b) => a - b);
        const percentile = p => Number(latencies[Math.min(latencies.length - 1, Math.ceil(p * latencies.length) - 1)].toFixed(1));
        const cpu = process.cpuUsage(cpuBefore);
        process.stdout.write(JSON.stringify({ simulatedConnections: connections, publications: 3,
          deliveries: deliveries.length, maxAuthConcurrency: maxChecks,
          p50Ms: percentile(.50), p95Ms: percentile(.95), p99Ms: percentile(.99),
          throughputPerSecond: Number((deliveries.length * 1000 / elapsed).toFixed(1)),
          heapDeltaBytes: process.memoryUsage().heapUsed - heapBefore,
          cpuMs: Number(((cpu.user + cpu.system) / 1000).toFixed(1)) }) + '\n');
        expect(maxChecks).toBeLessThanOrEqual(8);
        expect(deliveries).toHaveLength(connections * 3);
        expect(new Set(deliveries.map(row => `${row.id}:${row.eventId}`)).size).toBe(connections * 3);
      } finally {
        await transport.detach();
        clearRealtimeSubscribers();
      }
    });
  }
});
