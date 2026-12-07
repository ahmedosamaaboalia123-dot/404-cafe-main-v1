import { AuditEventBuilder } from '../../platform/audit/audit-event.builder.js';

/**
 * AUD-F05: General Audit Activity Ingestion Service
 * Handles administrative, authentication, shifts, and system configuration activities.
 */

export async function recordAdminActionAudit(params = {}, context = {}) {
  const { action, details = {}, actor, targetEntity = { type: 'System', id: 'core' }, severity = 'INFO' } = params;

  return AuditEventBuilder.create()
    .withModule('EMPLOYEES')
    .withEventType('ADMIN_ACTION')
    .withAction(action || 'إجراء إداري')
    .byActor(actor)
    .forEntity(targetEntity.type, targetEntity.id, targetEntity.snapshot)
    .withSeverity(severity)
    .withMetadata(details)
    .save(context);
}

export async function recordAuthActivityAudit(params = {}, context = {}) {
  const { action, actor, success = true, ip, userAgent, reason } = params;

  return AuditEventBuilder.create()
    .withModule('AUTH')
    .withEventType(success ? 'AUTH_SUCCESS' : 'AUTH_FAILURE')
    .withAction(action || (success ? 'تسجيل دخول ناجح' : 'فشل تسجيل الدخول'))
    .byActor(actor || { type: 'ANONYMOUS', name: 'زائر / غير مسجل' })
    .forEntity('UserSession', actor?.id || 'session')
    .withResult(success ? 'SUCCESS' : 'DENIED')
    .withSeverity(success ? 'INFO' : 'WARNING')
    .withMetadata({
      ip: ip || null,
      userAgent: userAgent || null,
      reason: reason || null
    })
    .save(context);
}

export async function recordShiftOperationAudit(params = {}, context = {}) {
  const { action, shiftId, drawerId, actor, totals = {}, reason } = params;

  return AuditEventBuilder.create()
    .withModule('DRAWER')
    .withEventType('SHIFT_OPERATION')
    .withAction(action || 'عملية على الوردية')
    .byActor(actor)
    .forEntity('DrawerShift', shiftId || drawerId || 'shift')
    .withSeverity('INFO')
    .withMetadata({
      drawerId: String(drawerId || ''),
      totals,
      reason: reason || null
    })
    .save(context);
}

export async function recordSystemConfigAudit(params = {}, context = {}) {
  const { configKey, before, after, actor, reason } = params;

  return AuditEventBuilder.create()
    .withModule('SYSTEM')
    .withEventType('CONFIG_CHANGE')
    .withAction(`تعديل إعدادات النظام (${configKey})`)
    .byActor(actor)
    .forEntity('SystemSetting', configKey)
    .withChanges(before, after)
    .withSeverity('WARNING')
    .withMetadata({ reason: reason || 'تحديث من لوحة التحكم' })
    .save(context);
}
