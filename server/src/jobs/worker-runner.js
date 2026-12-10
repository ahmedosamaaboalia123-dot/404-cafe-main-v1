import { withJobLease } from '../platform/jobs/job-lease.js';

export function startWorkers(jobs = [], { logger = console, leaseRunner = withJobLease } = {}) {
  const names = new Set();
  for (const job of jobs) {
    if (!job.name || names.has(job.name) || typeof job.run !== 'function' || !Number.isSafeInteger(job.intervalMs) || job.intervalMs < 1 ||
        (job.firstRun !== undefined && !['immediate', 'after-interval'].includes(job.firstRun)) ||
        (job.distributedLeaseMs != null && (!Number.isSafeInteger(job.distributedLeaseMs) || job.distributedLeaseMs < 100))) {
      throw new Error('Invalid or duplicate worker definition');
    }
    names.add(job.name);
  }
  let stopped = false;
  const stopController = new globalThis.AbortController();
  const states = jobs.map((job) => ({
    name: job.name,
    intervalMs: job.intervalMs,
    firstRun: job.firstRun ?? (job.runOnStart ? 'immediate' : 'after-interval'),
    distributedLeaseMs: job.distributedLeaseMs ?? null,
    timer: null,
    running: false,
    inFlightPromise: null,
    runCount: 0,
    errorCount: 0,
    skippedCount: 0,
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

    // Defer even synchronous jobs until inFlightPromise has been registered.
    const runPromise = Promise.resolve().then(async () => {
      try {
        if (stopped) return;
        if (state.distributedLeaseMs) {
          const outcome = await leaseRunner(state.name, (handle) => {
            const signal = globalThis.AbortSignal.any([stopController.signal, handle.signal]);
            if (signal.aborted) return;
            handle.assertOwned();
            return state.run({ jobLease: handle, signal });
          }, { leaseMs: state.distributedLeaseMs });
          if (outcome.skipped) {
            state.skippedCount += 1;
            return;
          }
          if (outcome.lost) throw Object.assign(new Error('Job lease lost'), { code: 'JOB_LEASE_LOST' });
        } else {
          await state.run({ signal: stopController.signal });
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
    });

    state.inFlightPromise = runPromise;
    return runPromise;
  };

  for (const state of states) {
    if (state.firstRun === 'immediate') {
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
        firstRun: s.firstRun,
        skippedCount: s.skippedCount,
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
      stopController.abort(new Error('WORKERS_STOPPING'));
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
