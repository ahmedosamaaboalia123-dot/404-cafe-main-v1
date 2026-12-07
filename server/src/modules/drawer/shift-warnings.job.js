import { tickShiftWarnings as runTickShiftWarnings } from '../../jobs/shift-warnings.job.js';

export async function tickShiftWarnings(context = {}) {
  return runTickShiftWarnings(context);
}

/**
 * Starts a recurring background runner for shift warnings check (DRW-S14).
 * Returns a handle with a stop() function for graceful teardown.
 */
export function startShiftWarningsRunner(options = {}) {
  const { intervalMs = 60000, context = {}, onError } = options;
  let running = false;

  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await tickShiftWarnings(context);
    } catch (err) {
      if (typeof onError === 'function') {
        onError(err);
      } else {
        console.error('Shift warnings runner error:', err);
      }
    } finally {
      running = false;
    }
  }, intervalMs);

  // Do not hold process alive if this is a background runner
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    stop: () => clearInterval(timer),
    tick: () => tickShiftWarnings(context)
  };
}
