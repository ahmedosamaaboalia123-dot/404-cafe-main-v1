import { Server } from 'socket.io';
import { employeeAuth } from '../../platform/auth/employee-auth.middleware.js';
import { isRoomAllowed } from './realtime.rooms.js';
import { subscribeRealtime } from './realtime.publisher.js';
import { resolveGuestSession } from '../table-experience/table-experience.middleware.js';

const MAX_SUBSCRIBE_ROOMS = 20;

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
  const tableToken = handshake?.auth?.tableToken ?? handshake?.headers?.['x-table-token'] ?? (token && !handshake?.auth?.isEmployee ? token : null);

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
      // Not a valid employee token; fall through to public/table check
    }
  }

  // 2. Try table guest session authentication (TSV-S05 & TSV-D09)
  const candidateTableToken = handshake?.auth?.tableToken || token;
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
  io.use(async (socket, next) => {
    try {
      if (d.lifecycle && !d.lifecycle.isReady()) return next(new Error('SERVICE_NOT_READY'));
      socket.data.identity = await resolveSocketIdentity(socket.handshake, d);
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
  io.on('connection', (socket) => {
    socket.on('subscribe', (rooms, ack) => {
      if (d.lifecycle && !d.lifecycle.isReady()) {
        if (typeof ack === 'function') ack({ rooms: [], error: 'SERVICE_DRAINING' });
        return;
      }
      const wanted = (Array.isArray(rooms) ? rooms : []).slice(0, MAX_SUBSCRIBE_ROOMS);
      const identity = socket.data.identity;
      const allowed = wanted.filter(
        (room) => typeof room === 'string' && isRoomAllowed(room, identity)
      );
      for (const room of allowed) socket.join(room);
      if (typeof ack === 'function') ack({ rooms: allowed });
    });
  });
  const unsubscribe = subscribeRealtime(async ({ rooms, envelope }) => {
    // Socket.IO broadcasts to the union of rooms, not once per membership.
    if (rooms.length) io.to(rooms).emit('event', envelope);
  });
  const detach = async () => {
    unsubscribe();
    if (typeof io.close === 'function') await io.close();
  };
  return { io, detach };
}
