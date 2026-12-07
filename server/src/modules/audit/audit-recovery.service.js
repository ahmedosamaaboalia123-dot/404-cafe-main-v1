import { flushAuditBuffer, getAuditBufferStats } from '../../platform/audit/audit-resilience.js';

/**
 * AUD-S16: Audit Resilience Recovery Service & Worker
 * Drains and recovers audit events buffered in-memory during transient database outages
 * once connectivity is restored.
 */

class AuditRecoveryService {
  constructor() {
    this.totalRecovered = 0;
    this.lastRecoveredCount = 0;
    this.lastAttemptAt = null;
    this.lastError = null;
    this.isProcessing = false;
  }

  /**
   * Triggers an immediate recovery drain of the in-memory resilience queue
   */
  async triggerAuditRecovery(context = {}) {
    if (this.isProcessing) {
      return {
        recovered: 0,
        status: 'BUSY',
        messageAr: 'عملية الاسترجاع قيد المعالجة بالفعل'
      };
    }

    const stats = getAuditBufferStats();
    if (stats.queueLength === 0) {
      return {
        recovered: 0,
        status: 'EMPTY',
        messageAr: 'لا توجد أحداث معلقة في مصفوفة الصمود'
      };
    }

    this.isProcessing = true;
    this.lastAttemptAt = new Date();

    try {
      const result = await flushAuditBuffer(context);
      const count = result.flushedCount || 0;
      this.lastRecoveredCount = count;
      this.totalRecovered += count;
      this.lastError = result.error || null;

      return {
        recovered: count,
        remaining: result.remainingCount ?? 0,
        status: result.error ? 'PARTIAL_SUCCESS' : 'SUCCESS',
        messageAr: `تم استرجاع وكتابة ${count} حدث بنجاح في قاعدة البيانات`
      };
    } catch (err) {
      this.lastError = err.message;
      return {
        recovered: 0,
        status: 'ERROR',
        error: err.message,
        messageAr: 'فشل استرجاع الأحداث المعلقة، تم الإبقاء عليها في الذاكرة'
      };
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Returns current recovery service metrics and resilience buffer health
   */
  getStatus() {
    const bufferStats = getAuditBufferStats();
    return {
      isProcessing: this.isProcessing,
      isHealthy: !this.lastError && bufferStats.queueLength < 500,
      totalRecovered: this.totalRecovered,
      lastRecoveredCount: this.lastRecoveredCount,
      lastAttemptAt: this.lastAttemptAt,
      lastError: this.lastError,
      buffer: bufferStats
    };
  }
}

export const auditRecoveryService = new AuditRecoveryService();

export function triggerAuditRecovery(context) {
  return auditRecoveryService.triggerAuditRecovery(context);
}

export function getAuditRecoveryStatus() {
  return auditRecoveryService.getStatus();
}

export default auditRecoveryService;
