import { unwrapData } from "@/api/envelope";
import { operationHeaders, runTrackedOperation } from "@/api/idempotency";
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
    const send = async (key) => unwrapData(await v1Client.post(PREPARATION_ENDPOINTS.markItemReady(itemId), body, { headers: operationHeaders({ idempotencyKey: key }) }));
    return idempotencyKey ? send(idempotencyKey) : runTrackedOperation("orders.item-ready", String(itemId), send);
  },

  async markWholeReady(orderId, body = {}, idempotencyKey) {
    const send = async (key) => unwrapData(await v1Client.post(PREPARATION_ENDPOINTS.markWholeReady(orderId), body, { headers: operationHeaders({ idempotencyKey: key }) }));
    return idempotencyKey ? send(idempotencyKey) : runTrackedOperation("orders.ready-all", String(orderId), send);
  },

  async revertItemReady(itemId, body = {}, idempotencyKey) {
    const send = async (key) => unwrapData(await v1Client.post(PREPARATION_ENDPOINTS.revertItemReady(itemId), body, { headers: operationHeaders({ idempotencyKey: key }) }));
    return idempotencyKey ? send(idempotencyKey) : runTrackedOperation("orders.item-revert", String(itemId), send);
  },

  async revertWholeReady(orderId, body = {}, idempotencyKey) {
    const send = async (key) => unwrapData(await v1Client.post(PREPARATION_ENDPOINTS.revertWholeReady(orderId), body, { headers: operationHeaders({ idempotencyKey: key }) }));
    return idempotencyKey ? send(idempotencyKey) : runTrackedOperation("orders.revert", String(orderId), send);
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
