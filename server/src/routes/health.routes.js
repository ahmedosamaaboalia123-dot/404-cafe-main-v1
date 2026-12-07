import { Router } from 'express';
import { sendSuccess, sendServiceUnavailable } from '../platform/http/response.js';

export function createHealthRouter({ healthProbe, buildInfo, lifecycle = null }) {
  const router = Router();
  router.get('/health/live', (_req, res) => sendSuccess(res, { status: 'UP' }));
  router.get('/health/ready', async (_req, res, next) => {
    try {
      const dependencies = await healthProbe();
      const lifecycleState = lifecycle?.getState?.() ?? 'READY';
      const depsReady = Object.values(dependencies).every(
        (item) => item.status === 'UP' || item.required === false
      );
      const ready = lifecycleState === 'READY' && depsReady;
      const data = { status: ready ? 'UP' : 'DOWN', lifecycle: lifecycleState, dependencies };
      return ready
        ? sendSuccess(res, data)
        : sendServiceUnavailable(res, {
            code: lifecycleState === 'DRAINING' ? 'SERVICE_DRAINING' : 'SERVICE_NOT_READY',
            messageAr:
              lifecycleState === 'DRAINING'
                ? 'الخادم قيد الإغلاق الآمن'
                : 'الخدمة غير جاهزة',
            retryable: true,
            details: data
          });
    } catch (error) {
      return next(error);
    }
  });
  router.get('/system/version', (_req, res) => sendSuccess(res, buildInfo));
  return router;
}
