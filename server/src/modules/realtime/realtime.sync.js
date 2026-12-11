import { ApiError } from '../../platform/http/api-error.js';
import mongoose from 'mongoose';
import { employeeAuth } from '../../platform/auth/employee-auth.middleware.js';
import { OutboxEvent } from '../../platform/events/outbox-event.model.js';
import { hashToken } from '../../shared/utils/hash-token.js';
import { Order } from '../orders/order.models.js';
import { TableSession } from '../tables/tables.models.js';
import { TableOrderProposal } from '../table-experience/table-experience.models.js';
import { CustomerOrderCredential } from '../customer-experience/customer-experience.models.js';
import { resolveGuestSession } from '../table-experience/table-experience.middleware.js';
import { resolveAccessSession } from '../customer-experience/customer-experience.middleware.js';
import { AGGREGATE_PERMISSIONS, isEventAllowedForRoom, isRoomAllowed, resolveEventRooms } from './realtime.rooms.js';
import { mapRealtimePayload, projectRealtimeEnvelope } from './realtime.mapper.js';

const SYNC_FETCH_LIMIT = 101;
const SYNC_PAGE_SIZE = 100;
const MAX_ROOMS = 20;

function runMiddleware(middleware, req) {
  return new Promise((resolve, reject) => {
    middleware(req, { set() {} }, (error) => (error ? reject(error) : resolve()));
  });
}

export async function resolveSyncIdentity(req, d = {}, context = {}) {
  const models = context.syncModels ?? {};
  const header = req.get?.('authorization');
  if (header?.startsWith('Bearer ')) {
    await runMiddleware(employeeAuth(d.config, d.authDependencies), req);
    if (req.auth?.actorType === 'EMPLOYEE') return {
      kind: 'employee',
      actorId: String(req.auth.actorId),
      permissions: [...(req.auth.permissions ?? [])]
    };
    throw new ApiError({ code: 'AUTH_REQUIRED', status: 401, messageAr: 'تسجيل الدخول مطلوب' });
  }
  const rooms = new Set();
  const credentialModel = models.CustomerOrderCredential ?? CustomerOrderCredential;
  for (const [headerName, hashField, expiryField] of [
    ['x-order-action-token', 'orderActionTokenHash', 'actionExpiresAt'],
    ['x-tracking-read-token', 'trackingReadTokenHash', 'readExpiresAt']
  ]) {
    const token = req.get?.(headerName);
    if (typeof token !== 'string' || !token || token.length > 512) continue;
    const now = context.now ?? new Date();
    const credential = await credentialModel.findOne({
      [hashField]: hashToken(token), status: 'ACTIVE', [expiryField]: { $gt: now }
    });
    if (credential?.status === 'ACTIVE' && credential.orderId &&
        new Date(credential[expiryField]).getTime() > new Date(now).getTime()) {
      rooms.add(`order:${credential.orderId}`);
    }
  }
  const tableToken = req.get?.('x-table-token');
  if (tableToken) {
    try {
      const guestResolver = context.guestResolver ?? resolveGuestSession;
      const session = await guestResolver(tableToken, context);
      rooms.add(`guest-session:${session._id}`);
      rooms.add(`table:${session.tableNumber}`);
    } catch {
      // Invalid guest tokens simply grant no rooms.
    }
  }
  const customerToken = req.get?.('x-customer-session');
  if (customerToken) {
    try {
      const accessResolver = context.accessResolver ?? resolveAccessSession;
      const session = await accessResolver(customerToken, context);
      rooms.add(`customer-session:${session._id}`);
      const orderModel = models.Order ?? Order;
      const orders = await orderModel
        .find({ customerId: session.customerId })
        .select({ _id: 1 })
        .limit(50)
        .lean();
      for (const order of orders) rooms.add(`order:${order._id}`);
    } catch {
      // Invalid customer sessions simply grant no rooms.
    }
  }
  if (rooms.size === 0)
    throw new ApiError({
      code: 'PUBLIC_SYNC_UNAUTHORIZED',
      status: 401,
      messageAr: 'بيانات المزامنة غير صالحة'
    });
  return { kind: 'public', rooms: [...rooms] };
}

function parseRooms(input) {
  const list = Array.isArray(input) ? input : String(input ?? '').split(',');
  return [...new Set(list.filter(room => typeof room === 'string').map((room) => room.trim()).filter(Boolean))].slice(0, MAX_ROOMS);
}

function roomQuery(room) {
  const [prefix, value, id] = room.split(':');
  const ids = value && mongoose.isValidObjectId(value)
    ? [value, new mongoose.Types.ObjectId(value)] : [value];
  if (prefix === 'aggregate' && value && id) return { aggregateType: value, aggregateId: id };
  if (prefix === 'order' && value) return { $or: [{ aggregateType: 'Order', aggregateId: value }, { 'payloadSafe.orderId': { $in: ids } }] };
  if (prefix === 'table' && /^\d+$/.test(value ?? '')) return { 'payloadSafe.tableNumber': { $in: [Number(value), value] } };
  if (prefix === 'guest-session' && value) return { aggregateType: 'TableOrderProposal', 'payloadSafe.guestSessionId': { $in: ids } };
  if (prefix === 'material' && value) return { $or: [{ aggregateType: 'RawMaterial', aggregateId: value }, { 'payloadSafe.materialId': { $in: ids } }] };
  if (prefix === 'supplier' && value) return { $or: [{ aggregateType: 'Supplier', aggregateId: value }, { 'payloadSafe.supplierId': { $in: ids } }] };
  const types = Object.keys(AGGREGATE_PERMISSIONS).filter((aggregateType) =>
    resolveEventRooms({ aggregateType, aggregateId: 'sample', payloadSafe: {} }).includes(room)
  );
  return types.length ? { aggregateType: { $in: types } } : { _id: null };
}

function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    const at = new Date(value.at);
    if (!Number.isFinite(at.getTime()) || !mongoose.isValidObjectId(value.id)) throw new Error('invalid cursor');
    return { at, id: new mongoose.Types.ObjectId(value.id) };
  } catch {
    throw new ApiError({ code: 'VALIDATION_ERROR', status: 400, messageAr: 'مؤشر المزامنة غير صالح' });
  }
}

function encodeCursor(event) {
  return Buffer.from(JSON.stringify({ at: new Date(event.createdAt).toISOString(), id: String(event._id) })).toString('base64url');
}

async function snapshotForRoom(room, models) {
  if (room.startsWith('order:')) {
    const orderId = room.slice('order:'.length);
    const orderModel = models.Order ?? Order;
    const order = await orderModel.findById(orderId).lean();
    if (!order) return null;
    return {
      aggregateType: 'Order',
      aggregateId: String(order._id),
      currentSequence: order.eventSequence ?? 0,
      state: { status: order.status, paymentStatus: order.paymentStatus }
    };
  }
  if (room.startsWith('table:')) {
    const tableNumber = Number(room.slice('table:'.length));
    if (!Number.isInteger(tableNumber)) return null;
    const sessionModel = models.TableSession ?? TableSession;
    const session = await sessionModel
      .findOne({ tableNumber, status: { $in: ['OPEN', 'CLOSING'] } })
      .lean();
    if (!session) return null;
    return {
      aggregateType: 'TableSession',
      aggregateId: String(session._id),
      currentSequence: 0,
      state: { status: session.status, tableNumber }
    };
  }
  if (room.startsWith('guest-session:')) {
    const proposalModel = models.TableOrderProposal ?? TableOrderProposal;
    const proposals = await proposalModel
      .find({ guestSessionId: room.slice('guest-session:'.length) })
      .select({ _id: 1, status: 1 })
      .lean();
    if (proposals.length === 0) return null;
    return {
      aggregateType: 'TableOrderProposal',
      aggregateId: String(proposals[0]._id),
      currentSequence: 0,
      state: { openProposals: proposals.length }
    };
  }
  return null;
}

export async function syncAggregates(input = {}, identity, context = {}) {
  const models = context.syncModels ?? {};
  const rooms = parseRooms(input.rooms).filter((room) => isRoomAllowed(room, identity));
  const afterSequence = Number(input.afterSequence ?? 0);
  if (rooms.length === 0) return { snapshots: [], events: [], hasMore: false };
  const outboxModel = models.OutboxEvent ?? OutboxEvent;
  const cursor = decodeCursor(input.cursor);
  const query = { status: { $ne: 'DEAD' }, $or: rooms.map(roomQuery) };
  if (cursor) query.$and = [{ $or: [
    { createdAt: { $gt: cursor.at } },
    { createdAt: cursor.at, _id: { $gt: cursor.id } }
  ] }];
  const candidates = await outboxModel
    .find(query)
    .sort({ createdAt: 1, _id: 1 })
    .limit(SYNC_FETCH_LIMIT)
    .lean();
  const requested = new Set(rooms);
  const events = [];
  let lastCandidate = null;
  for (const candidate of candidates) {
    lastCandidate = candidate;
    const eventRooms = resolveEventRooms(candidate);
    if (!eventRooms.some((room) => requested.has(room) && isEventAllowedForRoom(candidate, room, identity))) continue;
    if (!cursor && typeof candidate.sequence === 'number' && candidate.sequence <= afterSequence) continue;
    events.push(projectRealtimeEnvelope(mapRealtimePayload(candidate), identity));
    if (events.length >= SYNC_PAGE_SIZE) break;
  }
  const hasMore = candidates.length >= SYNC_FETCH_LIMIT;
  const snapshots = [];
  for (const room of rooms) {
    if (
      !room.startsWith('order:') &&
      !room.startsWith('table:') &&
      !room.startsWith('guest-session:')
    )
      continue;
    const snapshot = await snapshotForRoom(room, models);
    if (snapshot) snapshots.push(snapshot);
  }
  return { snapshots, events, hasMore, nextCursor: lastCandidate ? encodeCursor(lastCandidate) : null };
}

export { SYNC_PAGE_SIZE, MAX_ROOMS };
