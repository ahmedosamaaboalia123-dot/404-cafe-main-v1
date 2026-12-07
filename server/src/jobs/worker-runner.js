import { withJobLease } from '../platform/jobs/job-lease.js';

export function startWorkers(jobs = [], { logger = console } = {}) {
  let stopped = false;
  const states = jobs.map((job) => ({
    name: job.name,
    intervalMs: Math.max(1, Number(job.intervalMs) || 1_000),
    runOnStart: Boolean(job.runOnStart),
    distributedLeaseMs: job.distributedLeaseMs ?? null,
    timer: null,
    running: false,
    inFlightPromise: null,
    runCount: 0,
    errorCount: 0,
    lastStartedAt: null,
    lastCompletedAt: null,
    lastError: null,
    run: job.run
  }));

  const scheduleNext = (state, delayMs) => {
    if (stopped) return;
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      state.timer = null;
      void executeTick(state);
    }, delayMs);
    if (typeof state.timer.unref === 'function') state.timer.unref();
  };

  const executeTick = async (state) => {
    if (stopped || state.running) return;
    state.running = true;
    state.lastStartedAt = new Date().toISOString();

    const runPromise = (async () => {
      try {
        if (state.distributedLeaseMs) {
          await withJobLease(state.name, () => state.run(), {
            leaseMs: state.distributedLeaseMs
          });
        } else {
          await state.run();
        }
        state.runCount += 1;
        state.lastError = null;
      } catch (error) {
        state.errorCount += 1;
        state.lastError = error?.code ?? error?.message ?? 'WORKER_FAILED';
        logger.error({
          worker: state.name,
          code: error?.code ?? 'WORKER_FAILED',
          message: error?.message
        });
      } finally {
        state.running = false;
        state.inFlightPromise = null;
        state.lastCompletedAt = new Date().toISOString();
        if (!stopped) {
          scheduleNext(state, state.intervalMs);
        }
      }
    })();

    state.inFlightPromise = runPromise;
    return runPromise;
  };

  for (const state of states) {
    if (state.runOnStart) {
      scheduleNext(state, 0);
    } else {
      scheduleNext(state, state.intervalMs);
    }
  }

  return {
    getStatus() {
      return states.map((s) => ({
        name: s.name,
        intervalMs: s.intervalMs,
        running: s.running,
        runCount: s.runCount,
        errorCount: s.errorCount,
        lastStartedAt: s.lastStartedAt,
        lastCompletedAt: s.lastCompletedAt,
        lastError: s.lastError
      }));
    },
    stop({ timeoutMs = 5_000 } = {}) {
      stopped = true;
      for (const state of states) {
        if (state.timer) {
          clearTimeout(state.timer);
          state.timer = null;
        }
      }
      const active = states.map((s) => s.inFlightPromise).filter(Boolean);
      if (active.length === 0) {
        return Promise.resolve({ drained: true, remaining: 0 });
      }
      return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          const remaining = states.filter((s) => s.running).length;
          resolve({ drained: remaining === 0, remaining, timedOut: true });
        }, Math.max(10, Number(timeoutMs) || 5_000));
        timer.unref?.();

        Promise.allSettled(active).then(() => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ drained: true, remaining: 0, timedOut: false });
        });
      });
    }
  };
}
