/**
 * AUD-S12: Hexagonal Architecture Ports for Audit Module
 * Cleanly separates domain interfaces from infrastructure adapters.
 */

/**
 * @typedef {Object} AuditQueryPort
 * @property {(filters: Object, context?: Object) => Promise<Object>} getAuditScreen
 * @property {(filters: Object, context?: Object) => Promise<Object>} getOrdersAuditScreen
 * @property {(id: string, context?: Object) => Promise<Object>} getAuditEvent
 * @property {(entityType: string, entityId: string, filters?: Object, context?: Object) => Promise<Object>} getEntityTimeline
 */

/**
 * @typedef {Object} AuditCommandPort
 * @property {(payload: Object, context?: Object) => Promise<Object|null>} recordAuditEvent
 * @property {(params: Object, context?: Object) => Promise<Object|null>} recordOrderCancellationAudit
 * @property {(params: Object, context?: Object) => Promise<Object|null>} recordItemVoidAudit
 * @property {(params: Object, context?: Object) => Promise<Object|null>} recordOrderRefundAudit
 * @property {(params: Object, context?: Object) => Promise<Object|null>} recordKitchenTicketAudit
 */

/**
 * @typedef {Object} EmployeeDirectoryPort
 * @property {(employeeIds: string[], context?: Object) => Promise<Record<string, string>>} getNamesByIds
 */

/**
 * @typedef {Object} AuditExportPort
 * @property {(filters: Object, context?: Object) => Promise<string>} generateAuditCsvString
 * @property {(filters: Object, res: Object, context?: Object) => Promise<void>} streamAuditCsv
 */

/**
 * @typedef {Object} CircuitBreakerPort
 * @property {() => { state: string, isAvailable: boolean }} getState
 * @property {() => void} reset
 * @property {() => void} trip
 * @property {(op: Function, fallback?: Function) => Promise<any>} execute
 */

/**
 * Port validator to ensure mock adapters implement the required hexagonal contract.
 */
export function validateAuditQueryPort(adapter) {
  if (!adapter || typeof adapter.getAuditScreen !== 'function' || typeof adapter.getAuditEvent !== 'function') {
    throw new Error('Adapter does not conform to AuditQueryPort interface');
  }
  return true;
}

export function validateAuditCommandPort(adapter) {
  if (!adapter || typeof adapter.recordAuditEvent !== 'function') {
    throw new Error('Adapter does not conform to AuditCommandPort interface');
  }
  return true;
}
