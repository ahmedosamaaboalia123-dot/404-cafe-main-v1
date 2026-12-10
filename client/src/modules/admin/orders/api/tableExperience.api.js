import { unwrapData } from "@/api/envelope";
import { operationHeaders, runTrackedOperation } from "@/api/idempotency";
import { normalizePageParams } from "@/api/pagination";
import { v1Client } from "@/api/v1Client";
const post = async (url, body, key) => unwrapData(await v1Client.post(url, body, { headers: operationHeaders({ idempotencyKey: key }) }));
export const TABLE_PROPOSAL_ENDPOINTS = Object.freeze({
  list: "/table-order-proposals",
  details: (id) => `/table-order-proposals/${encodeURIComponent(id)}`,
  startReview: (id) => `/table-order-proposals/${encodeURIComponent(id)}/start-review`,
  requestChanges: (id) => `/table-order-proposals/${encodeURIComponent(id)}/request-changes`,
  reject: (id) => `/table-order-proposals/${encodeURIComponent(id)}/reject`,
  confirm: (id) => `/table-order-proposals/${encodeURIComponent(id)}/confirm`,
});
export const tableExperienceApi = {
  proposals: async (params) => unwrapData(await v1Client.get(TABLE_PROPOSAL_ENDPOINTS.list, { params: normalizePageParams(params) })),
  proposal: async (id) => unwrapData(await v1Client.get(TABLE_PROPOSAL_ENDPOINTS.details(id))),
  startReview: (id, body, key) => key ? post(TABLE_PROPOSAL_ENDPOINTS.startReview(id), body, key) : runTrackedOperation("table-proposals.start-review", String(id), (trackedKey) => post(TABLE_PROPOSAL_ENDPOINTS.startReview(id), body, trackedKey)),
  requestChanges: (id, body, key) => key ? post(TABLE_PROPOSAL_ENDPOINTS.requestChanges(id), body, key) : runTrackedOperation("table-proposals.request-changes", String(id), (trackedKey) => post(TABLE_PROPOSAL_ENDPOINTS.requestChanges(id), body, trackedKey)),
  reject: (id, body, key) => key ? post(TABLE_PROPOSAL_ENDPOINTS.reject(id), body, key) : runTrackedOperation("table-proposals.reject", String(id), (trackedKey) => post(TABLE_PROPOSAL_ENDPOINTS.reject(id), body, trackedKey)),
  confirm: (id, body, key) => key ? post(TABLE_PROPOSAL_ENDPOINTS.confirm(id), body, key) : runTrackedOperation("table-proposals.confirm", String(id), (trackedKey) => post(TABLE_PROPOSAL_ENDPOINTS.confirm(id), body, trackedKey)),
};
