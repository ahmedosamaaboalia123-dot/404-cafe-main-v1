import { Server } from 'socket.io';
import { employeeAuth } from '../../platform/auth/employee-auth.middleware.js';
import { projectRealtimeEnvelope } from './realtime.mapper.js';
import { isEventAllowedForRoom, isRoomAllowed } from './realtime.rooms.js';
import { subscribeRealtime } from './realtime.publisher.js';
import { resolveSyncIdentity } from './realtime.sync.js';
import { resolveGuestSession } from '../table-experience/table-experience.middleware.js';

const MAX_SUBSCRIBE_ROOMS = 20;
const ROOM_RATE_LIMIT = 10;
const ROOM_RATE_WINDOW_MS = 10000;
const MAX_EVENT_IDS = 1024;

function authenticateSocket(token, d = {}) {
  const req = {
    get: (name) => (String(name).toLowerCase() === 'authorization' ? `Bearer ${token}` : undefined),
    requestId: `sock-${Date.now()}`,
    ip: 'socket'
  };
  return new Promise((resolve, reject) => {
    employeeAuth(d.config, d.authDependencies)(req, { set() {} }, (error) => {
      if (error || req.auth?.actorType !== 'EMPLOYEE') reject(error ?? new Error('unauthorized'));
      else resolve(req.auth);
    });
  });
}

async function resolveSocketIdentity(handshake, d = {}) {
  const token = handshake?.auth?.token;
  const tableToken = handshake?.auth?.tableToken ?? handshake?.headers?.['x-table-token'];
  const trackingReadToken = handshake?.auth?.trackingReadToken;

  if (trackingReadToken && !token && !tableToken) {
    const identity = await resolveSyncIdentity({
      get: (name) => name === 'x-tracking-read-token' ? trackingReadToken : undefined
    }, d, d.serviceContext ?? {});
    return identity;
  }

  // 1. Try employee authentication first if a token is present
  if (token) {
    try {
      const auth = await authenticateSocket(token, d);
      return {
        kind: 'employee',
        actorId: String(auth.actorId),
        permissions: [...(auth.permissions ?? [])]
      };
    } catch {
      if (!tableToken || handshake?.auth?.isEmployee) throw new Error('unauthorized');
    }
  }

  // 2. Try table guest session authentication (TSV-S05 & TSV-D09)
  const candidateTableToken = tableToken;
  if (candidateTableToken) {
    try {
      const guestResolver = d.serviceContext?.guestResolver ?? resolveGuestSession;
      const session = await guestResolver(candidateTableToken, d.serviceContext ?? {});
      if (session) {
        return {
          kind: 'public',
          guestSessionId: String(session._id),
          tableNumber: session.tableNumber,
          rooms: [
            `guest-session:${session._id}`,
            `table:${session.tableNumber}`
          ]
        };
      }
    } catch {
      // Invalid table token
    }
  }

  throw new Error('unauthorized');
}

export function attachSocketTransport(server, d = {}, ioFactory) {
  const createIo =
    ioFactory ??
    ((target) =>
      new Server(target, {
        cors: { origin: d.config?.http?.corsOrigins ?? [], credentials: false },
        maxHttpBufferSize: 1e5
      }));
  const io = createIo(server);
  let activeAuthChecks = 0;
  const authWaiters = [];
  async function withAuthSlot(work) {
    if (activeAuthChecks >= 8) {
      if (authWaiters.length >= 500) throw new Error('REALTIME_AUTH_BUSY');
      await new Promise((resolve) => authWaiters.push(resolve));
    } else {
      activeAuthChecks += 1;
    }
    try {
      return await work();
    } finally {
      const next = authWaiters.shift();
      if (next) next();
      else activeAuthChecks -= 1;
    }
  }
  io.use(async (socket, next) => {
    try {
      if (d.lifecycle && !d.lifecycle.isReady()) return next(new Error('SERVICE_NOT_READY'));
      socket.data.identity = await withAuthSlot(() => resolveSocketIdentity(socket.handshake, d));
      if (d.lifecycle && !d.lifecycle.isReady()) return next(new Error('SERVICE_NOT_READY'));
      // For backward compatibility with any employee handlers checking socket.data.auth
      if (socket.data.identity.kind === 'employee') {
        socket.data.auth = {
          actorType: 'EMPLOYEE',
          actorId: socket.data.identity.actorId,
          permissions: socket.data.identity.permissions
        };
      }
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });
  const connections = new Map();
  async function refreshIdentity(socket) {
    const identity = await withAuthSlot(() => resolveSocketIdentity(socket.handshake, d));
    const old = socket.data.identity;
    if (old.kind !== identity.kind || (old.kind === 'employee' ? old.actorId !== identity.actorId :
      old.guestSessionId !== identity.guestSessionId ||
      old.rooms?.join('|') !== identity.rooms?.join('|'))) {
      throw new Error('IDENTITY_CHANGED');
    }
    socket.data.identity = identity;
    if (identity.kind === 'employee') {
      socket.data.auth = { actorType: 'EMPLOYEE', actorId: identity.actorId, permissions: identity.permissions };
    }
    return identity;
  }
  io.on('connection', (socket) => {
    const state = { socket, rooms: new Set(), queue: Promise.resolve(), pending: 0, requests: [], eventIds: new Set() };
    connections.set(socket.id, state);
    socket.on('disconnect', () => connections.delete(socket.id));
    const admit = (ack) => {
      const now = Date.now();
      state.requests = state.requests.filter(time => now - time < ROOM_RATE_WINDOW_MS);
      if (state.requests.length >= ROOM_RATE_LIMIT) {
        if (typeof ack === 'function') ack({ rooms: [], error: 'SUBSCRIBE_RATE_LIMITED' });
        return false;
      }
      state.requests.push(now);
      return true;
    };
    socket.on('subscribe', (rooms, ack) => {
      if (!admit(ack)) return;
      if (state.pending >= 2) {
        if (typeof ack === 'function') ack({ rooms: [], error: 'SUBSCRIBE_BUSY' });
        return;
      }
      state.pending++;
      state.queue = state.queue.then(async () => {
        if (!connections.has(socket.id) || (d.lifecycle && !d.lifecycle.isReady())) {
          if (typeof ack === 'function') ack({ rooms: [], error: 'SERVICE_DRAINING' });
          return;
        }
        const identity = await refreshIdentity(socket);
        for (const room of state.rooms) {
          if (!isRoomAllowed(room, identity)) {
            await socket.leave(room);
            state.rooms.delete(room);
          }
        }
        const wanted = [...new Set((Array.isArray(rooms) ? rooms : []).slice(0, MAX_SUBSCRIBE_ROOMS))];
        const allowed = [];
        for (const room of wanted) {
          if (!isRoomAllowed(room, identity)) continue;
          if (!state.rooms.has(room)) {
            if (state.rooms.size >= MAX_SUBSCRIBE_ROOMS) continue;
            await socket.join(room);
            state.rooms.add(room);
          }
          allowed.push(room);
        }
        if (typeof ack === 'function') ack({ rooms: allowed });
      }).catch(() => {
        if (typeof ack === 'function') ack({ rooms: [], error: 'UNAUTHORIZED' });
        connections.delete(socket.id);
        socket.disconnect(true);
      }).finally(() => { state.pending--; });
    });
    socket.on('unsubscribe', (rooms, ack) => {
      if (!admit(ack)) return;
      if (state.pending >= 2) {
        if (typeof ack === 'function') ack({ rooms: [], error: 'SUBSCRIBE_BUSY' });
        return;
      }
      state.pending++;
      state.queue = state.queue.then(async () => {
        const removed = [];
        for (const room of [...new Set((Array.isArray(rooms) ? rooms : []).slice(0, MAX_SUBSCRIBE_ROOMS))]) {
          if (!state.rooms.has(room)) continue;
          state.rooms.delete(room);
          await socket.leave(room);
          removed.push(room);
        }
        if (typeof ack === 'function') ack({ rooms: removed });
      }).catch(() => {
        connections.delete(socket.id);
        socket.disconnect(true);
        if (typeof ack === 'function') ack({ rooms: [], error: 'UNSUBSCRIBE_FAILED' });
      }).finally(() => { state.pending--; });
    });
  });
  const unsubscribe = subscribeRealtime(async ({ rooms, envelope }) => {
    // Revalidate before delivery, not merely on initial handshake.
    const wanted = new Set(rooms);
    const matching = [...connections.values()].filter(state => [...state.rooms].some(room => wanted.has(room)));
    await Promise.all(matching.map(async state => {
        try {
          if (d.lifecycle && !d.lifecycle.isReady()) return;
          const identity = await refreshIdentity(state.socket);
          if (connections.get(state.socket.id) !== state) return;
          const authorizedRooms = [...state.rooms].filter(room => wanted.has(room) && isEventAllowedForRoom({
            aggregateType: envelope.aggregateType,
            aggregateId: envelope.aggregateId,
            payloadSafe: envelope.data
          }, room, identity));
          if (authorizedRooms.length) {
            const eventId = envelope.eventId;
            if (eventId && state.eventIds.has(eventId)) return;
            if (eventId) {
              state.eventIds.add(eventId);
              if (state.eventIds.size > MAX_EVENT_IDS) state.eventIds.delete(state.eventIds.values().next().value);
            }
            state.socket.emit('event', { ...projectRealtimeEnvelope(envelope, identity), rooms: authorizedRooms });
          }
        } catch {
          connections.delete(state.socket.id);
          state.socket.disconnect(true);
        }
    }));
  });
  const detach = async () => {
    unsubscribe();
    connections.clear();
    if (typeof io.close === 'function') await io.close();
  };
  return { io, detach };
}
