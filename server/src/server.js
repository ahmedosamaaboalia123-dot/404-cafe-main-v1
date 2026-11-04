import http from 'node:http';

// Bind the port IMMEDIATELY so Hostinger's ~3s startup deadline is met.
// Heavy modules are loaded dynamically afterwards.
const port = Number(process.env.PORT) || 5000;
const startingHandler = (_req, res) => {
  res.statusCode = 503;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ status: 'starting' }));
};
const server = http.createServer(startingHandler);
server.listen(port, () => {
  console.log(`404 Coffee API listening on port ${port}`);
});

async function startApplication() {
  console.log('API startup: loading runtime modules');
  const { bootstrap, shutdown } = await import('./bootstrap.js');
  const { startWorkers } = await import('./jobs/worker-runner.js');
  const { tickOutbox } = await import('./jobs/outbox.job.js');
  const { tickShiftWarnings } = await import('./jobs/shift-warnings.job.js');
  const { tickReportExports } = await import('./jobs/exports.job.js');
  const { processMediaCleanup } = await import('./modules/media/media.service.js');

  console.log('API startup: runtime modules loaded');
  const runtime = await bootstrap({ server, startupHandler: startingHandler });
  console.log('API startup: routes registered');
  const workers = runtime.config.workersEnabled
    ? startWorkers([
        { name: 'media-cleanup', intervalMs: 60000, run: () => processMediaCleanup({}) },
        { name: 'outbox', intervalMs: 5000, run: () => tickOutbox({}) },
        { name: 'shift-warnings', intervalMs: 60000, run: () => tickShiftWarnings({}) },
        { name: 'report-exports', intervalMs: 30000, run: () => tickReportExports({}) }
      ])
    : null;

  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    try {
      workers?.stop();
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
    setTimeout(() => process.exit(1), 20000);
    void Promise.resolve(stop(`UNHANDLED_${source}`)).then(
      () => process.exit(1),
      () => process.exit(1)
    );
  };
  process.on('unhandledRejection', failFast('REJECTION'));
  process.on('uncaughtException', failFast('EXCEPTION'));
}

startApplication().catch((error) => {
  console.error({ code: 'BOOTSTRAP_FAILED', message: error?.message ?? String(error) });
  server.close(() => process.exit(1));
});
