import { Router } from 'express';
import { createBackupService } from './backup.service.js';
import { WormPolicyViolationError } from './retention.policy.js';
import { employeeAuth } from '../auth/employee-auth.middleware.js';
import { requirePermission } from '../auth/permission.middleware.js';
import { AUTH_PERMISSIONS } from '../../shared/constants/auth.constants.js';

/**
 * 404 Coffee & Restaurant ERP - Backup & Disaster Recovery Routes
 * Module 5: Cloud Backup & Disaster Recovery (BCK-05)
 */

export function createBackupRouter(options = {}) {
  const router = Router();
  const service = options.backupService || createBackupService(options);

  // Backups contain the entire operational database. They must never be
  // exposed as an unauthenticated utility endpoint, particularly restore and
  // delete which are destructive production actions.
  router.use(employeeAuth(options.config, options.authDependencies));

  // 1. GET /backups - List all backups with WORM retention & cloud status
  router.get('/backups', requirePermission(AUTH_PERMISSIONS.BACKUPS_READ), async (_req, res, next) => {
    try {
      const backups = await service.getBackupsList();
      res.json({
        status: 'success',
        data: {
          backups,
          total: backups.length
        }
      });
    } catch (error) {
      next(error);
    }
  });

  // 2. POST /backups/trigger - Trigger immediate on-demand backup
  router.post('/backups/trigger', requirePermission(AUTH_PERMISSIONS.BACKUPS_CREATE), async (req, res, next) => {
    try {
      const result = await service.triggerBackup(req.body);
      res.status(201).json({
        status: 'success',
        data: {
          backup: result
        }
      });
    } catch (error) {
      next(error);
    }
  });

  // 3. POST /backups/verify/:id - Verify integrity and SHA-256 of backup
  router.post('/backups/verify/:id', requirePermission(AUTH_PERMISSIONS.BACKUPS_VERIFY), async (req, res, next) => {
    try {
      const result = await service.verifyBackup(req.params.id);
      res.json({
        status: 'success',
        data: {
          verification: result
        }
      });
    } catch (error) {
      next(error);
    }
  });

  // 4. POST /backups/restore - 3-Click disaster recovery restoration
  router.post('/backups/restore', requirePermission(AUTH_PERMISSIONS.BACKUPS_RESTORE), async (req, res, next) => {
    try {
      const { backupId, confirmationCode } = req.body || {};
      const result = await service.restoreBackup({
        backupId,
        confirmationCode,
        user: req.user
      });
      res.json({
        status: 'success',
        data: result
      });
    } catch (error) {
      res.status(400).json({
        status: 'fail',
        code: 'RESTORE_FAILED',
        message: error.message
      });
    }
  });

  // 5. DELETE /backups/:id - Delete backup (strictly checked by 168-hour WORM policy)
  router.delete('/backups/:id', requirePermission(AUTH_PERMISSIONS.BACKUPS_DELETE), async (req, res, next) => {
    try {
      const result = await service.deleteBackup(req.params.id);
      res.json({
        status: 'success',
        data: result
      });
    } catch (error) {
      if (error instanceof WormPolicyViolationError || error.code === 'WORM_POLICY_VIOLATION') {
        return res.status(403).json({
          status: 'fail',
          code: 'WORM_POLICY_VIOLATION',
          message: error.message,
          details: error.backupDetails
        });
      }
      next(error);
    }
  });

  return router;
}
