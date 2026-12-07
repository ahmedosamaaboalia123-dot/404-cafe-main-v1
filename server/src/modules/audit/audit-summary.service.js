import { AuditEvent } from '../../platform/audit/audit-event.model.js';

/**
 * AUD-S20: Supervisor Shift Audit Summary Service
 * Aggregates real-time governance metrics and sensitive activities for shift supervisors.
 */

export async function getShiftAuditSummary(params = {}, context = {}) {
  const model = context.auditModel ?? AuditEvent;
  const from = params.from ? new Date(params.from) : new Date(Date.now() - 12 * 60 * 60 * 1000);
  const to = params.to ? new Date(params.to) : new Date();

  const timeFilter = { occurredAt: { $gte: from, $lte: to } };

  const [totalEvents, summaryStats, sensitiveActions] = await Promise.all([
    model.countDocuments(timeFilter),
    model
      .aggregate([
        { $match: timeFilter },
        {
          $group: {
            _id: null,
            criticalCount: { $sum: { $cond: [{ $eq: ['$severity', 'CRITICAL'] }, 1, 0] } },
            warningCount: { $sum: { $cond: [{ $eq: ['$severity', 'WARNING'] }, 1, 0] } },
            deniedCount: { $sum: { $cond: [{ $eq: ['$result', 'DENIED'] }, 1, 0] } },
            failedCount: { $sum: { $cond: [{ $eq: ['$result', 'FAILED'] }, 1, 0] } }
          }
        }
      ])
      .catch(() => []),
    model
      .find({
        ...timeFilter,
        eventType: { $in: ['ORDER_CANCELLED', 'ORDER_REFUNDED', 'ORDER_ITEM_VOIDED', 'DRAWER_DIFFERENCE', 'AUTH_FAILURE'] }
      })
      .select('eventNo eventType action actor result severity occurredAt')
      .sort({ occurredAt: -1 })
      .limit(10)
      .lean()
  ]);

  const stats = summaryStats[0] || { criticalCount: 0, warningCount: 0, deniedCount: 0, failedCount: 0 };

  return {
    window: { from, to },
    totalEvents,
    criticalCount: stats.criticalCount,
    warningCount: stats.warningCount,
    deniedCount: stats.deniedCount,
    failedCount: stats.failedCount,
    recentSensitiveActions: sensitiveActions
  };
}
