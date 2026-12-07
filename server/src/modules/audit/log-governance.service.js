import { AuditEvent } from '../../platform/audit/audit-event.model.js';

/**
 * AUD-S18: Sovereign Audit Storage & Governance Monitor
 * Monitors storage footprint, collection sizes, and document volume to avoid runaway database growth.
 */

export async function getAuditStorageMetrics(context = {}) {
  const model = context.auditModel ?? AuditEvent;

  let totalDocuments = 0;
  if (typeof model.estimatedDocumentCount === 'function') {
    totalDocuments = await model.estimatedDocumentCount();
  } else if (typeof model.countDocuments === 'function') {
    totalDocuments = await model.countDocuments({});
  }

  // Estimated average document size for audit records is ~500 bytes (with snapshot & metadata)
  const estimatedBytes = totalDocuments * 512;
  const estimatedMegabytes = Number((estimatedBytes / (1024 * 1024)).toFixed(2));

  // Determine storage alert level
  let status = 'HEALTHY';
  let messageAr = 'مساحة تخزين سجلات التدقيق في الحدود الطبيعية والمثالية';

  if (totalDocuments > 2_000_000 || estimatedMegabytes > 1024) {
    status = 'CRITICAL';
    messageAr = 'تجاوز حجم سجلات التدقيق 1 جيجابايت؛ يوصى بجدولة تصدير وأرشفة خارجية';
  } else if (totalDocuments > 500_000 || estimatedMegabytes > 256) {
    status = 'WARNING';
    messageAr = 'حجم سجلات التدقيق مرتفع نسبياً؛ ينصح بمراجعة فترات الاحتفاظ';
  }

  return {
    status,
    totalDocuments,
    estimatedMegabytes,
    averageDocumentSizeBytes: 512,
    messageAr,
    checkedAt: new Date().toISOString()
  };
}
