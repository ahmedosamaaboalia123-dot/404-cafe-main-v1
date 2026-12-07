import { unwrapData } from "@/api/envelope";
import { operationHeaders } from "@/api/idempotency";
import { normalizePageParams } from "@/api/pagination";
import { v1Client } from "@/api/v1Client";

export const AUDIT_ENDPOINTS = Object.freeze({
  screen: "/audit-events-screen",
  details: (id) => `/audit-events/${encodeURIComponent(id)}`,
  timeline: (entityType, entityId) => `/entities/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}/timeline`,
  requestExport: "/audit-events/exports",
  exportStatus: (id) => `/audit-events/exports/${encodeURIComponent(id)}`,
  exportCsv: "/audit-events/export-csv",
});

export const auditApi = {
  // AUD-C15: Support AbortSignal cancellation to prevent memory leaks and zombie network requests
  async screen(params = {}, options = {}) {
    return unwrapData(
      await v1Client.get(AUDIT_ENDPOINTS.screen, {
        params: normalizePageParams(params, { allowLargeLimit: true }),
        signal: options.signal
      })
    );
  },
  async details(id, options = {}) {
    return unwrapData(
      await v1Client.get(AUDIT_ENDPOINTS.details(id), { signal: options.signal })
    );
  },
  async timeline(entityType, entityId, params = {}, options = {}) {
    return unwrapData(
      await v1Client.get(AUDIT_ENDPOINTS.timeline(entityType, entityId), {
        params: normalizePageParams(params),
        signal: options.signal
      })
    );
  },
  async requestExport(body, idempotencyKey) {
    return unwrapData(
      await v1Client.post(AUDIT_ENDPOINTS.requestExport, body, {
        headers: operationHeaders({ idempotencyKey })
      })
    );
  },
  async exportStatus(statusUrl, options = {}) {
    return unwrapData(await v1Client.get(statusUrl, { signal: options.signal }));
  },
  // AUD-F15: Direct CSV streaming download with UTF-8 BOM
  async downloadCsv(params = {}) {
    const response = await v1Client.get(AUDIT_ENDPOINTS.exportCsv, {
      params: normalizePageParams(params, { allowLargeLimit: true }),
      responseType: 'blob'
    });
    const blob = new Blob([response.data], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `audit-ledger-${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  },
};
