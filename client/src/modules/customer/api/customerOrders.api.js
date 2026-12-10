import { unwrapData } from "@/api/envelope";
import { operationHeaders, runPublicTrackedOperation } from "@/api/idempotency";
import { normalizePageParams } from "@/api/pagination";
import { v1Client } from "@/api/v1Client";
const readHeaders = (token) => ({ "X-Tracking-Read-Token": token }); const actionHeaders = (token, key) => ({ "X-Order-Action-Token": token, ...operationHeaders({ idempotencyKey: key }) });
const encode = encodeURIComponent;
export const PUBLIC_ORDER_ENDPOINTS = Object.freeze({
  create: "/public-orders",
  lookup: "/public-orders/lookup",
  checkoutStatus: "/public-orders/checkout-status",
  actionStatus: (number) => `/public-orders/${encode(number)}/operation-status`,
  tracking: (number) => `/public-orders/${encode(number)}/tracking`,
  items: (number) => `/public-orders/${encode(number)}/items`,
  cancellation: (number) => `/public-orders/${encode(number)}/cancellation-request`,
  receive: (number) => `/public-orders/${encode(number)}/receive`,
  reviews: (number) => `/public-orders/${encode(number)}/reviews`,
  accessSessions: "/customer-access-sessions",
  history: "/customer/orders",
});
export const customerOrdersApi = {
  checkout: async (body, key, config = {}) => unwrapData(await v1Client.post(PUBLIC_ORDER_ENDPOINTS.create, body, { ...config, skipAdminAuth: true, headers: { ...config.headers, ...operationHeaders({ idempotencyKey: key }) } })),
  pendingActions: async (number,token) => unwrapData(await v1Client.get(`/public-orders/${encode(number)}/pending-operations`, {skipAdminAuth:true,headers:actionHeaders(token)})),
  actionStatus: async (number, token, scope, recoveryToken, acknowledge = false) => unwrapData(await v1Client.post(PUBLIC_ORDER_ENDPOINTS.actionStatus(number), { scope, recoveryToken, ...(acknowledge ? {acknowledge:true} : {}) }, { skipAdminAuth: true, headers: actionHeaders(token) })),
  checkoutStatus: async (phone, recoveryToken) => unwrapData(await v1Client.post(PUBLIC_ORDER_ENDPOINTS.checkoutStatus, { phone, recoveryToken }, { skipAdminAuth: true })),
  lookup: async (body) => unwrapData(await v1Client.post(PUBLIC_ORDER_ENDPOINTS.lookup, body, { skipAdminAuth: true })),
  tracking: async (number, token) => unwrapData(await v1Client.get(PUBLIC_ORDER_ENDPOINTS.tracking(number), { skipAdminAuth: true, headers: readHeaders(token) })),
  addItems: async (number, body, token) => runPublicTrackedOperation("public-orders.append", String(number), async (key) => unwrapData(await v1Client.post(PUBLIC_ORDER_ENDPOINTS.items(number), body, { skipAdminAuth: true, headers: actionHeaders(token, key) }))),
  cancel: async (number, body, token) => runPublicTrackedOperation("public-orders.cancel", String(number), async (key) => unwrapData(await v1Client.post(PUBLIC_ORDER_ENDPOINTS.cancellation(number), body, { skipAdminAuth: true, headers: actionHeaders(token, key) }))),
  receive: async (number, body, token) => runPublicTrackedOperation("public-orders.receive", String(number), async (key) => unwrapData(await v1Client.post(PUBLIC_ORDER_ENDPOINTS.receive(number), body, { skipAdminAuth: true, headers: actionHeaders(token, key) }))),
  review: async (number, body, token) => runPublicTrackedOperation("public-orders.review", String(number), async (key) => unwrapData(await v1Client.post(PUBLIC_ORDER_ENDPOINTS.reviews(number), body, { skipAdminAuth: true, headers: actionHeaders(token, key) }))),
  createAccessSession: async (body, key) => unwrapData(await v1Client.post(PUBLIC_ORDER_ENDPOINTS.accessSessions, body, { skipAdminAuth: true, headers: operationHeaders({ idempotencyKey: key }) })),
  history: async (params, sessionToken) => unwrapData(await v1Client.get(PUBLIC_ORDER_ENDPOINTS.history, { skipAdminAuth: true, params: normalizePageParams(params), headers: { "X-Customer-Session": sessionToken } })),
};
