import { unwrapData } from "@/api/envelope";
import { operationHeaders } from "@/api/idempotency";
import { normalizePageParams } from "@/api/pagination";
import { v1Client } from "@/api/v1Client";

export const PREPARATION_ENDPOINTS = Object.freeze({
  dashboard: "/preparation-screen",
  orders: "/preparation/orders",
  orderDetails: (id) => `/preparation/orders/${encodeURIComponent(id)}`,
  markItemReady: (itemId) => `/preparation/order-items/${encodeURIComponent(itemId)}/ready`,
  markWholeReady: (id) => `/preparation/orders/${encodeURIComponent(id)}/ready-all`,
  revertItemReady: (itemId) => `/preparation/order-items/${encodeURIComponent(itemId)}/revert`,
  revertWholeReady: (id) => `/preparation/orders/${encodeURIComponent(id)}/revert`,
  heartbeat: "/preparation/stations/heartbeat",
  stationsHealth: "/preparation/stations/health",
  delta: "/preparation/orders/delta",
  stationToken: "/preparation/stations/token",
  batchSummary: "/preparation/batch-summary",
});

const makeKdsKey = (prefix, idempotencyKey) =>
  idempotencyKey ||
  globalThis.crypto?.randomUUID?.() ||
  `kds-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export const preparationApi = {
  async getDashboard() {
    return unwrapData(await v1Client.get(PREPARATION_ENDPOINTS.dashboard));
  },

  async getScreen(params = {}) {
    return unwrapData(
      await v1Client.get(PREPARATION_ENDPOINTS.orders, {
        params: normalizePageParams(params),
      })
    );
  },

  async getOrderDetails(id) {
    return unwrapData(await v1Client.get(PREPARATION_ENDPOINTS.orderDetails(id)));
  },

  async markItemReady(itemId, body = {}, idempotencyKey) {
    return unwrapData(
      await v1Client.post(PREPARATION_ENDPOINTS.markItemReady(itemId), body, {
        headers: operationHeaders({ idempotencyKey: makeKdsKey("item-ready", idempotencyKey) }),
      })
    );
  },

  async markWholeReady(orderId, body = {}, idempotencyKey) {
    return unwrapData(
      await v1Client.post(PREPARATION_ENDPOINTS.markWholeReady(orderId), body, {
        headers: operationHeaders({ idempotencyKey: makeKdsKey("whole-ready", idempotencyKey) }),
      })
    );
  },

  async revertItemReady(itemId, body = {}, idempotencyKey) {
    return unwrapData(
      await v1Client.post(PREPARATION_ENDPOINTS.revertItemReady(itemId), body, {
        headers: operationHeaders({ idempotencyKey: makeKdsKey("item-revert", idempotencyKey) }),
      })
    );
  },

  async revertWholeReady(orderId, body = {}, idempotencyKey) {
    return unwrapData(
      await v1Client.post(PREPARATION_ENDPOINTS.revertWholeReady(orderId), body, {
        headers: operationHeaders({ idempotencyKey: makeKdsKey("whole-revert", idempotencyKey) }),
      })
    );
  },

  async getBatchSummary(params = {}) {
    return unwrapData(
      await v1Client.get(PREPARATION_ENDPOINTS.batchSummary, {
        params,
      })
    );
  },

  async sendHeartbeat(body = {}) {
    return unwrapData(await v1Client.post(PREPARATION_ENDPOINTS.heartbeat, body));
  },

  async getStationsHealth() {
    return unwrapData(await v1Client.get(PREPARATION_ENDPOINTS.stationsHealth));
  },

  async getDeltaUpdates(sinceSequence = 0) {
    return unwrapData(
      await v1Client.get(PREPARATION_ENDPOINTS.delta, {
        params: { sinceSequence },
      })
    );
  },

  async getStationToken(station = "all") {
    return unwrapData(
      await v1Client.post(PREPARATION_ENDPOINTS.stationToken, { station })
    );
  },
};
