import { describe, expect, it, vi } from "vitest";
import { createSequenceStore } from "@/realtime/sequenceStore";
import { applyRealtimeEvent, invalidateForEvent, queryKeysForEvent } from "@/realtime/eventQueryMap";
import { createRoomConnection } from "@/realtime/socketManager";
import { publicSyncHeaders } from "@/realtime/syncClient";

function fakeSocket() {
  const handlers = new Map();
  return {
    connected: false, emitted: [],
    on: vi.fn((name, fn) => { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); }),
    off: vi.fn((name, fn) => handlers.get(name)?.delete(fn)),
    emit: vi.fn(function(name, payload) { this.emitted.push([name, payload]); }),
    trigger(name, payload) { handlers.get(name)?.forEach((handler) => handler(payload)); },
  };
}

describe("realtime sequence handling", () => {
  it("rejects duplicate ids and stale aggregate sequences", () => {
    const store = createSequenceStore();
    expect(store.accept({ eventId: "1", aggregateType: "Order", aggregateId: "o1", sequence: 1 }).accepted).toBe(true);
    expect(store.accept({ eventId: "1", aggregateType: "Order", aggregateId: "o1", sequence: 1 }).reason).toBe("DUPLICATE");
    expect(store.accept({ eventId: "2", aggregateType: "Order", aggregateId: "o1", sequence: 1 }).reason).toBe("STALE");
  });
  it("detects a sequence gap without mixing aggregates", () => {
    const store = createSequenceStore();
    store.accept({ aggregateType: "Order", aggregateId: "a", sequence: 1 });
    expect(store.accept({ aggregateType: "Order", aggregateId: "a", sequence: 3 }).gap).toBe(true);
    expect(store.accept({ aggregateType: "Order", aggregateId: "b", sequence: 1 }).gap).toBe(false);
  });
});

describe("realtime room lifecycle", () => {
  it("subscribes, catches up, accepts an event once, and removes listeners", async () => {
    const socket = fakeSocket(); const onEvent = vi.fn();
    const sync = vi.fn().mockResolvedValue({ snapshots: [], events: [], hasMore: false });
    const connection = createRoomConnection({ socket, rooms: ["admin:orders", "admin:orders"], onEvent, sync });
    socket.trigger("connect");
    await Promise.resolve();
    await connection.catchUp();
    expect(socket.emit).toHaveBeenCalledWith("subscribe", ["admin:orders"], expect.any(Function));
    const event = { eventId: "unique-room-event", aggregateType: "Order", aggregateId: "o9", sequence: 1, rooms: ["admin:orders"] };
    socket.trigger("event", event); socket.trigger("event", event);
    expect(onEvent).toHaveBeenCalledOnce();
    connection.dispose();
    expect(socket.off.mock.calls.map(([event]) => event)).toEqual(["connect", "event", "connect", "disconnect"]);
    expect(socket.emit).toHaveBeenCalledWith("unsubscribe", ["admin:orders"]);
  });
  it("shares subscriptions and delivers only to matching active rooms", async () => {
    const socket = fakeSocket();
    const sync = vi.fn().mockResolvedValue({ snapshots: [], events: [], hasMore: false });
    const orders = vi.fn(); const inventory = vi.fn(); const otherOrders = vi.fn();
    const first = createRoomConnection({ socket, rooms: ["admin:orders"], onEvent: orders, sync });
    const second = createRoomConnection({ socket, rooms: ["admin:orders"], onEvent: otherOrders, sync });
    const third = createRoomConnection({ socket, rooms: ["admin:inventory"], onEvent: inventory, sync });
    socket.trigger("connect");
    await Promise.resolve();
    expect(socket.emitted.filter(([name]) => name === "subscribe")).toEqual([["subscribe", ["admin:orders", "admin:inventory"]]]);
    const event = { eventId: "shared-room-event", aggregateType: "Order", aggregateId: "o1", sequence: 1, rooms: ["admin:orders"] };
    socket.trigger("event", event); socket.trigger("event", event);
    expect(orders).toHaveBeenCalledOnce();
    expect(otherOrders).toHaveBeenCalledOnce();
    expect(inventory).not.toHaveBeenCalled();
    first.dispose();
    await Promise.resolve();
    expect(socket.emitted.filter(([name]) => name === "unsubscribe")).toEqual([]);
    second.dispose();
    await Promise.resolve();
    expect(socket.emitted.filter(([name]) => name === "unsubscribe")).toEqual([["unsubscribe", ["admin:orders"]]]);
    third.dispose();
  });
  it("resubscribes active rooms once after reconnect", async () => {
    const socket = fakeSocket();
    const sync = vi.fn().mockResolvedValue({ snapshots: [], events: [], hasMore: false });
    const connection = createRoomConnection({ socket, rooms: ["admin:orders"], sync });
    socket.trigger("connect");
    await Promise.resolve();
    socket.trigger("disconnect");
    socket.trigger("connect");
    await Promise.resolve();
    expect(socket.emitted.filter(([name]) => name === "subscribe")).toHaveLength(2);
    connection.dispose();
  });
  it("does not deliver a late sync response to a disposed page", async () => {
    const socket = fakeSocket();
    let finishSync;
    const sync = vi.fn(() => new Promise((resolve) => { finishSync = resolve; }));
    const onEvent = vi.fn(); const onSnapshot = vi.fn();
    const connection = createRoomConnection({ socket, rooms: ["admin:orders"], sync, onEvent, onSnapshot });
    const pending = connection.catchUp();
    connection.dispose();
    finishSync({ snapshots: [{}], events: [{ eventId: "late" }], hasMore: false });
    await pending;
    expect(onEvent).not.toHaveBeenCalled();
    expect(onSnapshot).not.toHaveBeenCalled();
  });
});

describe("targeted invalidation and public headers", () => {
  it("maps order events to focused query families", async () => {
    expect(queryKeysForEvent({ aggregateType: "Order" })).toEqual([["orders"], ["dashboard"]]);
    const queryClient = { invalidateQueries: vi.fn().mockResolvedValue() };
    await invalidateForEvent({ aggregateType: "TableServiceRequest" }, queryClient);
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["table-services"] });
  });
  it("creates only supplied public credential headers", () => {
    expect(publicSyncHeaders({ tableToken: "t", trackingReadToken: "r" })).toEqual({ "X-Table-Token": "t", "X-Tracking-Read-Token": "r" });
  });
  it("batches repeated invalidations in a short window", async () => {
    vi.useFakeTimers();
    const queryClient = { invalidateQueries: vi.fn().mockResolvedValue() };
    applyRealtimeEvent({ aggregateType: "Order" }, queryClient, 50);
    applyRealtimeEvent({ aggregateType: "Order" }, queryClient, 50);
    await vi.advanceTimersByTimeAsync(50);
    expect(queryClient.invalidateQueries).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
