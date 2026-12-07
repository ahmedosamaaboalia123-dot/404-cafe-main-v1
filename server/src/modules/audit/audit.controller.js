import { sendAccepted, sendSuccess } from '../../platform/http/response.js';
import { getAuditEvent, getAuditScreen, getEntityTimeline } from './audit.queries.js';
import { getReportExportStatus, requestReportExport } from '../reports/reports.public-service.js';
import { Employee, Role } from '../employees/employee.models.js';
import { Order } from '../orders/order.models.js';
import { AuditEvent } from '../../platform/audit/audit-event.model.js';
import { streamAuditCsv } from './audit-export.service.js';

const ctx = (r, d) => ({
  ...r.auth,
  ...d.serviceContext,
  auditModels: d.serviceContext?.auditModels ?? { Employee, Role, Order }
});

export function createAuditController(d) {
  return {
    screen: async (r, s) => sendSuccess(s, await getAuditScreen(r.validated.query, ctx(r, d))),
    details: async (r, s) => sendSuccess(s, await getAuditEvent(r.validated.params.id, ctx(r, d))),
    timeline: async (r, s) =>
      sendSuccess(
        s,
        await getEntityTimeline(
          r.validated.params.entityType,
          r.validated.params.entityId,
          r.validated.query,
          ctx(r, d)
        )
      ),
    export: async (r, s) => {
      const result = await requestReportExport(
        {
          reportType: 'audit:events',
          filters: r.validated.body.filters,
          format: r.validated.body.format
        },
        ctx(r, d)
      );
      return sendAccepted(s, result);
    },
    exportDirectCsv: async (r, s) =>
      streamAuditCsv(r.validated?.query || r.query || {}, s, ctx(r, d)),
    exportStatus: async (r, s) =>
      sendSuccess(s, await getReportExportStatus(r.validated.params.id, ctx(r, d))),

    // AUD-S14: Health & Readiness Check Endpoint for Audit Subsystem
    health: async (r, s) => {
      const model = ctx(r, d).auditModel ?? AuditEvent;
      const count = typeof model.estimatedDocumentCount === 'function' ? await model.estimatedDocumentCount() : 0;
      return sendSuccess(s, {
        status: 'HEALTHY',
        module: 'AUDIT_LEDGER',
        ledgerReady: true,
        totalIndexedEvents: count,
        cairoTime: new Date().toISOString()
      });
    }
  };
}
