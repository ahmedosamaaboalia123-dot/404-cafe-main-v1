import { createAuditRouter } from './audit.routes.js';
import * as auditPublicService from './audit.public-service.js';
import { AuditEventBuilder } from '../../platform/audit/audit-event.builder.js';

/**
 * AUD-S01: Audit Ledger Bounded Context Definition
 * Establishes Domain-Driven Design boundaries and exposes standard interfaces.
 */
export const AuditModule = Object.freeze({
  name: 'AUDIT_LEDGER',
  version: '2.0.0',
  description: 'سجل الأحداث والطلبات والرقابة التراكمية السيادية',
  boundedContext: 'Observability & Sovereignty',
  router: createAuditRouter,
  service: auditPublicService,
  builder: AuditEventBuilder
});

export default AuditModule;
