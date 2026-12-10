import http from 'node:http';

// Bind the port IMMEDIATELY so Hostinger's ~3s startup deadline is met.
// Heavy modules are loaded dynamically afterwards, while incoming requests are
// queued briefly (~1-2s) and replayed once Express + Socket.IO are mounted so
// cold starts never surface 503 errors to users.
const port = Number(process.env.PORT) || 5000;
const pendingRequests = [];
const STARTUP_QUEUE_TIMEOUT_MS = 15_000;
const MAX_STARTUP_QUEUE = 100;
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function sendStarting503(res) {
  if (res.writableEnded || res.headersSent) return;
  res.statusCode = 503;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Retry-After', '2');
  res.end(
    JSON.stringify({
      ok: false,
      status: 'starting',
      error: {
        code: 'SERVICE_NOT_READY',
        messageAr: 'الخادم في وضع التشغيل المبدئي، حاول مرة أخرى بعد لحظات',
        retryable: true
      }
    })
  );
}

const startingHandler = (req, res) => {
  const method = String(req.method || 'GET').toUpperCase();
  // Never queue mutating requests during startup or exceed bounded queue capacity
  if (!READ_METHODS.has(method) || pendingRequests.length >= MAX_STARTUP_QUEUE) {
    sendStarting503(res);
    return;
  }
  const entry = { req, res, settled: false, timer: null };
  const finishWith503 = () => {
    if (entry.settled || res.writableEnded || res.headersSent) return;
    entry.settled = true;
    sendStarting503(res);
  };
  entry.timer = setTimeout(finishWith503, STARTUP_QUEUE_TIMEOUT_MS);
  entry.timer.unref?.();
  res.once('close', () => {
    entry.settled = true;
    clearTimeout(entry.timer);
  });
  pendingRequests.push(entry);
};

const flushPendingRequests = (serverInstance, ok) => {
  while (pendingRequests.length > 0) {
    const entry = pendingRequests.shift();
    clearTimeout(entry.timer);
    if (entry.settled || entry.res.writableEnded || entry.res.headersSent) continue;
    entry.settled = true;
    if (ok) {
      serverInstance.emit('request', entry.req, entry.res);
    } else {
      sendStarting503(entry.res);
    }
  }
};

const server = http.createServer(startingHandler);
server.listen(port, () => {
  console.log(`404 Coffee API listening on port ${port}`);
});

async function startApplication() {
  console.log('API startup: loading runtime modules');
  const { assertProductionReadiness } = await import('./config/env.js');
  assertProductionReadiness(process.env);

  const { bootstrap, shutdown } = await import('./bootstrap.js');
  const { startWorkers } = await import('./jobs/worker-runner.js');
  const { tickOutbox } = await import('./jobs/outbox.job.js');
  const { tickShiftWarnings } = await import('./jobs/shift-warnings.job.js');
  const { tickReportExports } = await import('./jobs/exports.job.js');
  const { processMediaCleanup } = await import('./modules/media/media.service.js');
  const { tickHourlyBackup } = await import('./platform/backup/backup.job.js');

  console.log('API startup: runtime modules loaded');
  const runtime = await bootstrap({ server, startupHandler: startingHandler });
  console.log('API startup: routes registered');
  flushPendingRequests(runtime.server, true);

  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    try {
      await shutdown(runtime, signal);
      process.exitCode = 0;
    } catch (error) {
      console.error(error);
      process.exitCode = 1;
    }
  };
  process.once('SIGTERM', () => void stop('SIGTERM'));
  process.once('SIGINT', () => void stop('SIGINT'));

  let failing = false;
  const failFast = (source) => (error) => {
    if (failing) return;
    failing = true;
    console.error({
      code: 'UNHANDLED_ERROR',
      source,
      message: error?.message ?? String(error)
    });
    const forceTimer = setTimeout(() => process.exit(1), 20000);
    forceTimer.unref?.();
    void Promise.resolve(stop(`UNHANDLED_${source}`)).then(
      () => process.exit(1),
      () => process.exit(1)
    );
  };
  process.on('unhandledRejection', failFast('REJECTION'));
  process.on('uncaughtException', failFast('EXCEPTION'));

  // Wait for database readiness and transaction capability verification BEFORE
  // signaling PM2 readiness or starting background workers.
  const isReady = await runtime.readyPromise;
  if (!isReady) {
    console.error({
      code: 'BOOTSTRAP_NOT_READY',
      message: 'Database connection or transaction topology verification failed during startup'
    });
    return;
  }

  if (runtime.config.workersEnabled && !stopping) {
    runtime.workers = startWorkers([
      { name: 'media-cleanup', intervalMs: 60000, run: () => processMediaCleanup({}) },
      { name: 'outbox', intervalMs: 5000, run: () => tickOutbox({ retryPolicy: runtime.config.outboxRetry }) },
      {
        name: 'shift-warnings',
        intervalMs: 60000,
        distributedLeaseMs: 55000,
        run: () => tickShiftWarnings({})
      },
      { name: 'report-exports', intervalMs: 30000, run: () => tickReportExports({}) },
      {
        name: 'hourly-backup',
        intervalMs: 3600000,
        distributedLeaseMs: 3500000,
        run: () => tickHourlyBackup({})
      }
    ]);
  }

  // PM2 Zero-downtime readiness notification (DEP-06) — only after real readiness
  if (!stopping && typeof process.send === 'function') {
    process.send('ready');
  }
}

startApplication().catch((error) => {
  console.error({ code: 'BOOTSTRAP_FAILED', message: error?.message ?? String(error) });
  flushPendingRequests(server, false);
  server.close(() => process.exit(1));
});
