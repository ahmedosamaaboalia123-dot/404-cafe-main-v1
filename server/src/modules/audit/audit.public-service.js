/**
 * AUD-S12 & AUD-S01: Sovereign Audit Module Public Service Facade
 * Hexagonal port exposed to other modules (Employees, Drawer, Orders, Inventory, Tables).
 */

export {
  getAuditEvent,
  getAuditScreen,
  getOrdersAuditScreen,
  getEntityTimeline,
  buildPolymorphicAuditQuery
} from './audit.queries.js';

export {
  recordAuditEvent,
  recordEntityEvent,
  recordSecurityEvent
} from './audit.service.js';

export {
  recordAdminActionAudit,
  recordAuthActivityAudit,
  recordShiftOperationAudit,
  recordSystemConfigAudit
} from './general-audit.service.js';

export {
  recordOrderCreatedAudit,
  recordOrderItemsAddedAudit,
  recordOrderKitchenSentAudit,
  recordOrderPaidAudit,
  recordOrderClosedAudit,
  recordOrderCancellationAudit,
  recordItemVoidAudit,
  recordOrderRefundAudit,
  recordKitchenTicketAudit
} from './order-audit.service.js';

export {
  buildOrderAuditSnapshot
} from './order-audit.dto.js';

export {
  auditListItemDto,
  auditDetailsDto,
  orderAuditListItemDto
} from './audit.dto.js';

export {
  calculateEntityDiff
} from '../../platform/audit/diff-engine.js';

export {
  AUDIT_EVENT_DICTIONARY,
  MODULE_LABELS,
  getEventLabel,
  getModuleLabel
} from './action-dictionary.js';

export {
  AuditEventBuilder
} from '../../platform/audit/audit-event.builder.js';

export {
  purgeEphemeralAuditLogs,
  isEventProtectedFromRetention
} from './audit-retention.service.js';

export {
  getAuditStorageMetrics
} from './log-governance.service.js';

export {
  getShiftAuditSummary
} from './audit-summary.service.js';

export {
  bufferAuditRecord,
  getAuditBufferStats,
  flushAuditBuffer,
  clearAuditBuffer
} from '../../platform/audit/audit-resilience.js';

export {
  assertCanReadAudit,
  assertCanExportAudit,
  assertCanPurgeAudit
} from './audit.guard.js';

export {
  triggerAuditRecovery,
  getAuditRecoveryStatus
} from './audit-recovery.service.js';

export {
  autoAuditMiddleware
} from './auto-audit.middleware.js';

export {
  redactFinancialPii,
  maskCardNumber
} from '../../platform/audit/pii-sanitizer.js';

export {
  writeAudit,
  writeAuditNonBlocking
} from '../../platform/audit/audit-writer.js';

export {
  AuditCircuitBreaker,
  auditCircuitBreaker,
  CIRCUIT_STATES
} from '../../platform/audit/audit-circuit-breaker.js';

export {
  generateAuditCsvString,
  streamAuditCsv,
  escapeCsvCell,
  formatEventToCsvRow,
  UTF8_BOM,
  AUDIT_CSV_HEADERS
} from './audit-export.service.js';
