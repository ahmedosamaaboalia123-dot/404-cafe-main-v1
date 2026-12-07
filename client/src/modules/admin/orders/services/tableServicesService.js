import { unwrapData } from "@/api/envelope";
import { operationHeaders } from "@/api/idempotency";
import { normalizePageParams } from "@/api/pagination";
import { v1Client } from "@/api/v1Client";

export const TABLE_SERVICE_ENDPOINTS = Object.freeze({
  screen: "/table-services-screen",
  resolve: (requestId) => `/table-service-requests/${encodeURIComponent(requestId)}/resolve`,
  acknowledge: (requestId) => `/table-service-requests/${encodeURIComponent(requestId)}/acknowledge`,
  cancel: (requestId) => `/table-service-requests/${encodeURIComponent(requestId)}/cancel`
});

export async function getTableServiceRequests(tab = "open", page = 1, filters = {}) {
  return unwrapData(
    await v1Client.get(TABLE_SERVICE_ENDPOINTS.screen, {
      params: normalizePageParams({
        tab,
        page,
        ...(filters.type ? { type: filters.type } : {}),
        ...(filters.tableNumber ? { tableNumber: filters.tableNumber } : {})
      })
    })
  );
}

export async function updateTableServiceRequest(requestId, expectedVersion, resolutionNote, key) {
  return unwrapData(
    await v1Client.post(
      TABLE_SERVICE_ENDPOINTS.resolve(requestId),
      { resultCode: "HANDLED", expectedVersion, ...(resolutionNote ? { resolutionNote } : {}) },
      { headers: operationHeaders({ idempotencyKey: key }) }
    )
  );
}

export async function acknowledgeTableServiceRequest(requestId, expectedVersion, note, key) {
  return unwrapData(
    await v1Client.post(
      TABLE_SERVICE_ENDPOINTS.acknowledge(requestId),
      { expectedVersion, ...(note ? { note } : {}) },
      { headers: operationHeaders({ idempotencyKey: key }) }
    )
  );
}

export async function cancelTableServiceRequest(requestId, expectedVersion, reason, key) {
  return unwrapData(
    await v1Client.post(
      TABLE_SERVICE_ENDPOINTS.cancel(requestId),
      { expectedVersion, ...(reason ? { reason } : {}) },
      { headers: operationHeaders({ idempotencyKey: key }) }
    )
  );
}
