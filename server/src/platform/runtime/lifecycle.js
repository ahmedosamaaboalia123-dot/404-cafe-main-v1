import { ApiError } from '../http/api-error.js';

export const LIFECYCLE_STATES = Object.freeze({
  STARTING: 'STARTING',
  READY: 'READY',
  DRAINING: 'DRAINING',
  FAILED: 'FAILED',
  STOPPED: 'STOPPED'
});

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createRuntimeLifecycle(initialState = LIFECYCLE_STATES.STARTING) {
  let state = initialState;
  let lastChangedAt = new Date().toISOString();
  let reason = null;

  return {
    getState() {
      return state;
    },
    isReady() {
      return state === LIFECYCLE_STATES.READY;
    },
    isDraining() {
      return state === LIFECYCLE_STATES.DRAINING || state === LIFECYCLE_STATES.STOPPED;
    },
    setState(nextState, { reason: nextReason = null } = {}) {
      state = nextState;
      reason = nextReason;
      lastChangedAt = new Date().toISOString();
      return state;
    },
    getDetails() {
      return { state, reason, lastChangedAt };
    }
  };
}

export function createLifecycleGate(lifecycle) {
  return function lifecycleGate(req, _res, next) {
    if (!lifecycle) return next();
    const state = lifecycle.getState();
    if (state === LIFECYCLE_STATES.READY) return next();

    const method = String(req.method || 'GET').toUpperCase();
    const isRead = READ_METHODS.has(method);

    if (state === LIFECYCLE_STATES.DRAINING || state === LIFECYCLE_STATES.STOPPED) {
      if (!isRead) {
        return next(
          new ApiError({
            code: 'SERVICE_DRAINING',
            status: 503,
            messageAr: 'الخادم قيد إعادة التشغيل الآمن، حاول مرة أخرى بعد لحظات',
            retryable: true,
            details: { lifecycleState: state }
          })
        );
      }
      return next();
    }

    if (state === LIFECYCLE_STATES.STARTING || state === LIFECYCLE_STATES.FAILED) {
      if (!isRead) {
        return next(
          new ApiError({
            code: 'SERVICE_NOT_READY',
            status: 503,
            messageAr: 'الخادم في وضع التشغيل المبدئي، حاول مرة أخرى بعد لحظات',
            retryable: true,
            details: { lifecycleState: state }
          })
        );
      }
    }
    return next();
  };
}
