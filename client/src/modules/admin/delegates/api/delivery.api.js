import { unwrapData } from "@/api/envelope";
import { operationHeaders, runAdminCommand } from "@/api/idempotency";
import { normalizePageParams } from "@/api/pagination";
import { v1Client } from "@/api/v1Client";

export const DELIVERY_ENDPOINTS = Object.freeze({
  screen: "/delegates-screen",
  create: "/delegates",
  delegate: (id) => `/delegates/${encodeURIComponent(id)}`,
  assign: (orderId) => `/orders/${encodeURIComponent(orderId)}/assign-delegate`,
  assignment: (id) => `/delivery-assignments/${encodeURIComponent(id)}`,
  handover: (id) => `/delivery-assignments/${encodeURIComponent(id)}/handover`,
  reassign: (id) => `/delivery-assignments/${encodeURIComponent(id)}/reassign`,
  failed: (id) => `/delivery-assignments/${encodeURIComponent(id)}/failed`,
  returned: (id) => `/delivery-assignments/${encodeURIComponent(id)}/returned`,
  confirm: (id) => `/delivery-assignments/${encodeURIComponent(id)}/admin-confirm-delivery`,
  deliver: (id) => `/delivery-assignments/${encodeURIComponent(id)}/deliver-to-customer`,
  settle: (id) => `/delivery-assignments/${encodeURIComponent(id)}/settle-cash`,
  recordWhatsapp: (id) => `/delivery-assignments/${encodeURIComponent(id)}/whatsapp-share-opened`,
});

const command = (scope, resource, url, body, suppliedKey, method = "post") =>
  runAdminCommand(scope, resource, body, suppliedKey, async (key) =>
    unwrapData(await v1Client[method](url, body, { headers: operationHeaders({ idempotencyKey: key }) })));
export const deliveryApi = {
  screen: async (params = {}) => unwrapData(await v1Client.get(DELIVERY_ENDPOINTS.screen, { params: normalizePageParams(params) })),
  createDelegate: (body, key) => command("delivery.delegate-create", "new", DELIVERY_ENDPOINTS.create, body, key),
  delegate: async (id, include = "activeOrders,history,cashLedger") => unwrapData(await v1Client.get(DELIVERY_ENDPOINTS.delegate(id), { params: { include } })),
  updateDelegate: (id, body, key) => command("delivery.delegate-update", String(id), DELIVERY_ENDPOINTS.delegate(id), body, key, "patch"),
  assign: (orderId, body, key) => command("delivery.assign", String(orderId), DELIVERY_ENDPOINTS.assign(orderId), body, key),
  assignment: async (id) => unwrapData(await v1Client.get(DELIVERY_ENDPOINTS.assignment(id))),
  handover: (id, body, key) => command("delivery.handover", String(id), DELIVERY_ENDPOINTS.handover(id), body, key),
  reassign: (id, body, key) => command("delivery.reassign", String(id), DELIVERY_ENDPOINTS.reassign(id), body, key),
  failed: (id, body, key) => command("delivery.failed", String(id), DELIVERY_ENDPOINTS.failed(id), body, key),
  returned: (id, body, key) => command("delivery.returned", String(id), DELIVERY_ENDPOINTS.returned(id), body, key),
  confirm: (id, body, key) => command("delivery.override", String(id), DELIVERY_ENDPOINTS.confirm(id), body, key),
  deliver: (id, body, key) => command("delivery.deliver", String(id), DELIVERY_ENDPOINTS.deliver(id), body, key),
  settle: (id, body, key) => command("delivery.settle", String(id), DELIVERY_ENDPOINTS.settle(id), body, key),
  recordWhatsapp: (id, body, key) => command("delivery.whatsapp", String(id), DELIVERY_ENDPOINTS.recordWhatsapp(id), body, key),
};
