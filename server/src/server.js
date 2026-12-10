import http from 'node:http';
import { createStartupQueue } from './platform/runtime/startup-queue.js';
import { createRuntimeLifecycle, LIFECYCLE_STATES } from './platform/runtime/lifecycle.js';
import { logger } from './platform/observability/logger.js';

// Bind the port IMMEDIATELY so Hostinger's ~3s startup deadline is met.
// Heavy modules are loaded dynamically afterwards, while incoming requests are
// queued within a bounded startup window and replayed only after readiness.
// Unsafe requests are rejected with a retryable API-contract 503.
const port = Number(process.env.PORT) || 5000;
const lifecycle = createRuntimeLifecycle();
const startupQueue = createStartupQueue();
const startingHandler = startupQueue.handler;
let stopping = false;
let runtime = null;
let shutdownRuntime = null;
let startupTask;
async function stop(signal) {
  if (stopping) return;
  stopping = true;
  lifecycle.setState(LIFECYCLE_STATES.DRAINING, { reason: signal });
  startupQueue.flush('DRAINING');
  const forceTimer = setTimeout(() => process.exit(1), (runtime?.config?.http?.shutdownGraceMs ?? 20000) + 2000);
  forceTimer.unref?.();
  try {
    if (!runtime) {
      server.close(() => {});
      await startupTask;
    }
    if (runtime && shutdownRuntime) {
      const result = await shutdownRuntime(runtime, signal);
      if (!result.clean) process.exit(1);
      process.exitCode = 0;
    }
  } catch (error) {
    console.error(error);
    process.exit(1);
  } finally {
    clearTimeout(forceTimer);
  }
}
process.once('SIGTERM', () => void stop('SIGTERM'));
process.once('SIGINT', () => void stop('SIGINT'));

const server = http.createServer(startingHandler);
server.listen(port, () => {
  logger.info('api_listening', { port });
});

async function startApplication() {
  logger.info('api_startup_loading');
  const { assertProductionReadiness } = await import('./config/env.js');
  assertProductionReadiness(process.env);

  const { bootstrap, shutdown } = await import('./bootstrap.js');
  shutdownRuntime = shutdown;
  const { startWorkers } = await import('./jobs/worker-runner.js');
  const { tickOutbox } = await import('./jobs/outbox.job.js');
  const { tickShiftWarnings } = await import('./jobs/shift-warnings.job.js');
  const { tickReportExports } = await import('./jobs/exports.job.js');
  const { processMediaCleanup } = await import('./modules/media/media.service.js');
  const { tickHourlyBackup } = await import('./platform/backup/backup.job.js');

  logger.info('api_startup_modules_loaded');
  if (stopping) return;
  runtime = await bootstrap({ server, startupHandler: startingHandler, lifecycle });
  const isReady = await runtime.readyPromise;
  if (stopping) return;
  if (!isReady) {
    startupQueue.flush('FAILED');
    const result = await shutdown(runtime, 'BOOTSTRAP_NOT_READY');
    if (!result.clean) process.exit(1);
    process.exitCode = 1;
    return;
  }
  startupQueue.flush('READY', (req, res) => runtime.server.emit('request', req, res));

  let failing = false;
  const failFast = (source) => (error) => {
    if (failing) return;
    failing = true;
    console.error({
      code: 'UNHANDLED_ERROR',
      source,
      message: error?.message ?? String(error)
    });
    const forceTimer = setTimeout(() => process.exit(1), (runtime?.config?.http?.shutdownGraceMs ?? 20000) + 2000);
    forceTimer.unref?.();
    void Promise.resolve(stop(`UNHANDLED_${source}`)).then(
      () => process.exit(1),
      () => process.exit(1)
    );
  };
  process.on('unhandledRejection', failFast('REJECTION'));
  process.on('uncaughtException', failFast('EXCEPTION'));

  if (runtime.config.workersEnabled && !stopping) {
    runtime.workers = startWorkers([
      { name: 'media-cleanup', intervalMs: 60000, firstRun: 'immediate', distributedLeaseMs: 55000, run: (ctx) => processMediaCleanup(ctx) },
      { name: 'outbox', intervalMs: 5000, firstRun: 'immediate', run: (ctx) => tickOutbox({ ...ctx, retryPolicy: runtime.config.outboxRetry }) },
      {
        name: 'shift-warnings',
        intervalMs: 60000,
        firstRun: 'immediate',
        distributedLeaseMs: 55000,
        run: (ctx) => tickShiftWarnings(ctx)
      },
      { name: 'report-exports', intervalMs: 30000, firstRun: 'immediate', distributedLeaseMs: 30000, run: (ctx) => tickReportExports(ctx) },
      {
        name: 'hourly-backup',
        intervalMs: 3600000,
        firstRun: 'after-interval',
        distributedLeaseMs: 3500000,
        run: (ctx) => tickHourlyBackup(ctx)
      }
    ]);
  }

  // PM2 Zero-downtime readiness notification (DEP-06) — only after real readiness
  if (!stopping && typeof process.send === 'function') {
    process.send('ready');
  }
}

startupTask = startApplication().catch(async (error) => {
  console.error({ code: 'BOOTSTRAP_FAILED', message: error?.message ?? String(error) });
  startupQueue.flush(stopping ? 'DRAINING' : 'FAILED');
  process.exitCode = 1;
  if (runtime && shutdownRuntime) {
    const result = await shutdownRuntime(runtime, 'BOOTSTRAP_FAILED').catch(() => null);
    if (!result?.clean) process.exit(1);
  } else if (server.listening) server.close(() => {});
});
