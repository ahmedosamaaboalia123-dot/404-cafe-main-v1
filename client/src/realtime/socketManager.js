import { io } from "socket.io-client";
import { appConfig } from "@/app/config";
import { browserSession } from "@/modules/auth/services/browserSession";
import { createSequenceStore } from "./sequenceStore";
import { syncRoom } from "./syncClient";

export function resolveSocketUrl() {
  if (import.meta.env.VITE_SOCKET_URL) return import.meta.env.VITE_SOCKET_URL.replace(/\/+$/, "");
  const api = String(appConfig.apiBaseUrl || "/api").replace(/\/+$/, "").replace(/\/api(?:\/v1)?$/i, "");
  return api || globalThis.location?.origin || "http://localhost:5000";
}

const socketRooms = new WeakMap();

function roomCoordinator(socket) {
  let coordinator = socketRooms.get(socket);
  if (coordinator) return coordinator;
  const owners = new Map();
  const subscribed = new Set();
  let ready = Boolean(socket.connected);
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    if (!ready) return;
    const added = [...owners.keys()].filter((room) => !subscribed.has(room));
    const removed = [...subscribed].filter((room) => !owners.has(room));
    if (removed.length) {
      removed.forEach((room) => subscribed.delete(room));
      socket.emit("unsubscribe", removed);
    }
    if (added.length) {
      added.forEach((room) => subscribed.add(room));
      socket.emit("subscribe", added, (ack) => {
        if (!ack?.error) return;
        added.forEach((room) => subscribed.delete(room));
        owners.forEach((listeners) => listeners.forEach((owner) => owner.onError?.(new Error(ack.error))));
      });
    }
  };
  const schedule = () => { if (!scheduled) { scheduled = true; queueMicrotask(flush); } };
  const handleConnect = () => { ready = true; subscribed.clear(); schedule(); };
  const handleDisconnect = () => { ready = false; subscribed.clear(); };
  socket.on("connect", handleConnect);
  socket.on("disconnect", handleDisconnect);
  coordinator = {
    add(rooms, onError) {
      const owner = { onError };
      rooms.forEach((room) => {
        if (!owners.has(room)) owners.set(room, new Set());
        owners.get(room).add(owner);
      });
      schedule();
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        rooms.forEach((room) => {
          const listeners = owners.get(room);
          listeners?.delete(owner);
          if (!listeners?.size) owners.delete(room);
        });
        schedule();
        if (owners.size) return;
        socket.off("connect", handleConnect);
        socket.off("disconnect", handleDisconnect);
        socketRooms.delete(socket);
        if (ready && subscribed.size) socket.emit("unsubscribe", [...subscribed]);
        subscribed.clear();
      };
    },
  };
  socketRooms.set(socket, coordinator);
  return coordinator;
}

export function createRoomConnection({ socket, rooms, onEvent, onSnapshot, onError, sync = syncRoom, syncHeaders = {}, onResync }) {
  const roomList = [...new Set((rooms || []).filter(Boolean))].slice(0, 20);
  const roomSet = new Set(roomList);
  const sequenceStore = createSequenceStore();
  const releaseRooms = roomCoordinator(socket).add(roomList, onError);
  let active = true;
  let syncing = null;
  let lastSequence = 0;
  let syncCursor = null;
  const catchUp = async () => {
    if (!active || syncing || !roomList.length) return syncing;
    syncing = (async () => {
      let more = true;
      while (active && more) {
        const previousCursor = syncCursor;
        const result = await sync(roomList, syncCursor ? 0 : lastSequence, syncHeaders, syncCursor);
        if (!active) return;
        if (result.nextCursor) syncCursor = result.nextCursor;
        result.snapshots?.forEach((snapshot) => onSnapshot?.(snapshot));
        for (const event of result.events || []) {
          const decision = sequenceStore.accept(event);
          if (decision.accepted) { lastSequence = Math.max(lastSequence, Number(event.sequence) || 0); onEvent?.(event); }
        }
        more = Boolean(result.hasMore && syncCursor && syncCursor !== previousCursor);
      }
    })().finally(() => { syncing = null; });
    return syncing;
  };
  const recover = () => catchUp()?.catch((error) => { if (active) onError?.(error); });
  const handleConnect = () => {
    void recover();
    onResync?.();
  };
  const handleEvent = (event) => {
    if (!Array.isArray(event?.rooms) || !event.rooms.some((room) => roomSet.has(room))) return;
    const decision = sequenceStore.accept(event);
    if (!decision.accepted) return;
    lastSequence = Math.max(lastSequence, Number(event.sequence) || 0);
    onEvent?.(event);
    if (decision.gap) void recover();
  };
  socket.on("connect", handleConnect);
  socket.on("event", handleEvent);
  if (socket.connected) handleConnect();
  return {
    catchUp,
    dispose() {
      active = false;
      socket.off("connect", handleConnect);
      socket.off("event", handleEvent);
      releaseRooms();
    }
  };
}

let adminSocket;
const scopes = new Map();
export function getAdminSocket() {
  if (!adminSocket) adminSocket = io(resolveSocketUrl(), { auth: { token: browserSession.token() }, transports: ["websocket", "polling"], autoConnect: Boolean(browserSession.token()) });
  return adminSocket;
}
export function updateAdminSocketToken(token) { if (adminSocket) { adminSocket.auth = { token }; adminSocket.disconnect().connect(); } }
export function disconnectAdminSocket() { adminSocket?.disconnect(); adminSocket = undefined; }

// The current backend Socket transport authenticates employee tokens. Public clients
// keep these factories for the planned transport and rely on REST sync as fallback.
export const createTrackingSocket = (token) => io(resolveSocketUrl(), { auth: { trackingReadToken: token }, transports: ["websocket", "polling"] });
export const createTableSocket = (tableToken) => io(resolveSocketUrl(), { auth: { tableToken }, transports: ["websocket", "polling"] });

function replaceScope(scope, socket, options, disconnectSocket = false) {
  scopes.get(scope)?.dispose();
  const roomConnection = createRoomConnection({ socket, ...options });
  let disposed = false;
  const connection = { socket, catchUp: roomConnection.catchUp, dispose() { if (disposed) return; disposed = true; roomConnection.dispose(); if (disconnectSocket) socket.disconnect(); if (scopes.get(scope) === connection) scopes.delete(scope); } };
  scopes.set(scope, connection);
  return connection;
}

export function connectAdmin({ scope = "admin", rooms, onEvent, onSnapshot, sync } = {}) {
  return replaceScope(scope, getAdminSocket(), { rooms, onEvent, onSnapshot, sync });
}
export function connectTracking({ scope, token, rooms, onEvent, onSnapshot, sync } = {}) {
  return replaceScope(scope || `tracking:${rooms?.[0] || "order"}`, createTrackingSocket(token), { rooms, onEvent, onSnapshot, sync, syncHeaders: { "X-Tracking-Read-Token": token } }, true);
}
export function connectTable({ scope, tableToken, rooms, onEvent, onSnapshot, sync } = {}) {
  return replaceScope(scope || `table:${rooms?.[0] || "guest"}`, createTableSocket(tableToken), { rooms, onEvent, onSnapshot, sync, syncHeaders: { "X-Table-Token": tableToken } }, true);
}
export function disconnectScope(scope) { scopes.get(scope)?.dispose(); }
