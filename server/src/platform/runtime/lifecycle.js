import { ApiError } from '../http/api-error.js';

export const LIFECYCLE_STATES = Object.freeze({
  STARTING: 'STARTING',
  READY: 'READY',
  DRAINING: 'DRAINING',
  FAILED: 'FAILED',
  STOPPED: 'STOPPED'
});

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
    transitionToReady() {
      if (state !== LIFECYCLE_STATES.STARTING && state !== LIFECYCLE_STATES.READY) {
        return false;
      }
      state = LIFECYCLE_STATES.READY;
      reason = null;
      lastChangedAt = new Date().toISOString();
      return true;
    },
    setState(nextState, { reason: nextReason = null } = {}) {
      // Prevent startup completion or failure from overriding an active shutdown
      if (
        (state === LIFECYCLE_STATES.DRAINING || state === LIFECYCLE_STATES.STOPPED) &&
        (nextState === LIFECYCLE_STATES.READY || nextState === LIFECYCLE_STATES.STARTING || nextState === LIFECYCLE_STATES.FAILED)
      ) {
        return state;
      }
      if (state === LIFECYCLE_STATES.STOPPED && nextState !== LIFECYCLE_STATES.STOPPED) {
        return state;
      }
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

    const draining = state === LIFECYCLE_STATES.DRAINING || state === LIFECYCLE_STATES.STOPPED;
    return next(new ApiError({
      code: draining ? 'SERVICE_DRAINING' : 'SERVICE_NOT_READY',
      status: 503,
      messageAr: draining ? 'الخادم قيد الإغلاق الآمن' : 'الخدمة غير جاهزة',
      retryable: true,
      details: { lifecycleState: state }
    }));
  };
}
