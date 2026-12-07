import { AUDIT_EVENT_DICTIONARY } from '../../modules/audit/action-dictionary.js';

/**
 * 404 Coffee & Restaurant ERP - Backup Failure & Disaster Event Notifier
 * Module 5: Cloud Backup & Disaster Recovery (BCK-06)
 *
 * Emits CRITICAL alerts, standardizes Arabic audit descriptions,
 * and records sovereign immutable events upon backup failures or disaster restorations.
 */

export class BackupNotifier {
  constructor(options = {}) {
    this.logger = options.logger || console;
    this.auditService = options.auditService || null;
    this.notificationChannel = options.notificationChannel || null;
  }

  /**
   * Notify on backup failure (CRITICAL)
   */
  async notifyFailure(payload = {}) {
    const { error, stage = 'unknown', backupId = 'unassigned', context = {} } = payload;
    const errorMessage = error?.message || String(error);
    const eventTime = new Date().toISOString();

    const alertDetails = {
      level: 'CRITICAL',
      event: 'BACKUP_FAILED',
      labelAr: AUDIT_EVENT_DICTIONARY.BACKUP_FAILED.labelAr,
      backupId,
      stage,
      errorMessage,
      timestamp: eventTime,
      context
    };

    this.logger.error('[CRITICAL_BACKUP_FAILURE]', alertDetails);

    // If an audit service or collection model is available, record immutable audit entry
    if (this.auditService && typeof this.auditService.logEvent === 'function') {
      try {
        await this.auditService.logEvent({
          action: 'BACKUP_FAILED',
          module: 'BACKUP',
          severity: 'CRITICAL',
          entityId: backupId,
          details: alertDetails,
          actor: 'SYSTEM_DAEMON'
        });
      } catch (auditErr) {
        this.logger.error('[AUDIT_LOG_BACKUP_FAIL_ERR]', auditErr);
      }
    }

    return alertDetails;
  }

  /**
   * Notify on successful backup creation (INFO)
   */
  async notifySuccess(payload = {}) {
    const { backupId, sizeBytes, checksumSha256, cloudStatus, durationMs } = payload;
    const summary = {
      level: 'INFO',
      event: 'BACKUP_CREATED',
      labelAr: AUDIT_EVENT_DICTIONARY.BACKUP_CREATED.labelAr,
      backupId,
      sizeBytes,
      checksumSha256: checksumSha256 ? `${checksumSha256.substring(0, 16)}...` : null,
      cloudStatus,
      durationMs,
      timestamp: new Date().toISOString()
    };

    this.logger.info('[BACKUP_SUCCESS]', summary);
    return summary;
  }

  /**
   * Notify on disaster recovery restoration attempt (CRITICAL / AUDIT)
   */
  async notifyRestoration(payload = {}) {
    const { backupId, initiatedBy, status = 'PENDING', preRestoreSnapshotId } = payload;
    const details = {
      level: 'CRITICAL',
      event: 'BACKUP_RESTORED',
      labelAr: AUDIT_EVENT_DICTIONARY.BACKUP_RESTORED.labelAr,
      backupId,
      initiatedBy: initiatedBy || 'ADMIN_USER',
      status,
      preRestoreSnapshotId,
      timestamp: new Date().toISOString()
    };

    this.logger.warn('[DISASTER_RECOVERY_EXECUTION]', details);
    return details;
  }
}

export const defaultBackupNotifier = new BackupNotifier();
