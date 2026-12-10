import http from 'node:http';
import { createApp } from './app.js';
import { loadBusinessConfig } from './config/business.js';
import { loadEnv, redactConfig } from './config/env.js';
import { attachSocketTransport } from './modules/realtime/socket-transport.js';
import { ensureSystemRoles } from './modules/employees/role.service.js';
import { getEmployeesHealthProbe } from './modules/employees/employees.public-service.js';
import {
  connectMongo,
  disconnectMongo,
  getMongoHealth,
  markMongoConnectionFailure
} from './platform/database/mongoose.js';
import { waitForActiveTransactions } from './platform/database/transaction.js';
import { createRuntimeLifecycle, LIFECYCLE_STATES } from './platform/runtime/lifecycle.js';
import { verifyDatabaseReadiness } from './platform/runtime/readiness-verifier.js';
import { createStartupQueue } from './platform/runtime/startup-queue.js';
import { logger } from './platform/observability/logger.js';

export async function bootstrap({
  env = process.env,
  connectDatabase = true,
  verifyReadiness = null,
  readinessVerifier = verifyDatabaseReadiness,
  server = null,
  startupHandler = null,
  lifecycle: suppliedLifecycle = null,
  startupDependencies = {}
} = {}) {
  const config = loadEnv(env);
  const businessConfig = loadBusinessConfig(config);
  const requireTransactions = config.environment === 'production';
  const shouldVerifyReadiness =
    verifyReadiness !== null ? Boolean(verifyReadiness) : config.environment === 'production';
  const lifecycle = suppliedLifecycle ?? createRuntimeLifecycle(
    connectDatabase ? LIFECYCLE_STATES.STARTING : LIFECYCLE_STATES.READY
  );

  let lastReadinessCheck = { ok: !shouldVerifyReadiness, migrations: { ok: true, pending: [] }, indexes: { ok: true, missing: [], incompatible: [] } };
  let readyPromise = Promise.resolve(true);
  if (connectDatabase) {
    readyPromise = (async () => {
      try {
        await (startupDependencies.connectMongo ?? connectMongo)({
          ...config.mongo,
          queryMaxTimeMs: Math.max(100, config.http.requestTimeoutMs - 100),
          requireTransactions
        });
        if (lifecycle.isDraining()) return false;
        if (shouldVerifyReadiness) {
          lastReadinessCheck = await readinessVerifier();
          if (!lastReadinessCheck.ok) {
            lifecycle.setState(LIFECYCLE_STATES.FAILED, {
              reason: 'DATABASE_READINESS_VERIFICATION_FAILED'
            });
            console.error({
              code: 'READINESS_VERIFICATION_FAILED',
              pendingMigrations: lastReadinessCheck.migrations.pending,
              missingIndexes: lastReadinessCheck.indexes.missing.map((m) => m.label),
              incompatibleIndexes: lastReadinessCheck.indexes.incompatible.map((i) => i.label)
            });
            return false;
          }
        }
        if (lifecycle.isDraining()) return false;
        await (startupDependencies.ensureSystemRoles ?? ensureSystemRoles)();
        const transitioned = lifecycle.transitionToReady();
        return transitioned;
      } catch (error) {
        markMongoConnectionFailure(error);
        lifecycle.setState(LIFECYCLE_STATES.FAILED, { reason: error?.message ?? 'DB_CONNECT_FAILED' });
        console.error({ code: 'DB_CONNECT_FAILED', message: error?.message });
        return false;
      }
    })();
  }

  const healthProbe = async () => ({
    mongodb: { ...getMongoHealth({ requireTransactions }), required: true },
    ...(shouldVerifyReadiness
      ? {
          migrationsAndIndexes: {
            status: lastReadinessCheck.ok ? 'UP' : 'DOWN',
            required: true,
            pendingMigrations: lastReadinessCheck.migrations.pending,
            missingIndexes: lastReadinessCheck.indexes.missing.length,
            incompatibleIndexes: lastReadinessCheck.indexes.incompatible.length
          }
        }
      : {}),
    employees: { ...(await getEmployeesHealthProbe()), required: false }
  });
  const buildInfo = {
    apiVersion: 'v1',
    schemaVersion: 1,
    build: process.env.APP_BUILD || 'development',
    business: { name: businessConfig.name },
    startedAt: new Date().toISOString()
  };
  const app = createApp({ config, healthProbe, buildInfo, lifecycle });
  const localQueue = server ? null : createStartupQueue();
  const resolvedServer = server || http.createServer(localQueue.handler);
  resolvedServer.requestTimeout = config.http.requestTimeoutMs;
  if (!server) {
    // Standalone mode (local dev / tests): bind here.
    resolvedServer.listen(config.port, () => {
      logger.info('api_listening', { port: config.port });
    });
  } else if (!resolvedServer.listening && !lifecycle.isDraining()) {
    resolvedServer.listen(config.port, () => {
      logger.info('api_listening', { port: config.port });
    });
  }
  // Do not expose the business API or socket transport until readiness completes.
  const ready = await readyPromise;
  if (localQueue) resolvedServer.removeListener('request', localQueue.handler);
  if (!ready && !server) resolvedServer.on('request', app);
  if (ready && startupHandler) resolvedServer.removeListener('request', startupHandler);
  if (ready) resolvedServer.on('request', app);
  let io = null, detach = async () => {};
  try {
    if (ready) ({ io, detach } = (startupDependencies.attachSocketTransport ?? attachSocketTransport)(resolvedServer, { config, lifecycle }));
  } catch (error) {
    lifecycle.setState(LIFECYCLE_STATES.FAILED, { reason: 'SOCKET_INITIALIZATION_FAILED' });
    localQueue?.flush('FAILED');
    if (resolvedServer.listening) resolvedServer.close();
    await disconnectMongo();
    throw error;
  }
  localQueue?.flush(ready ? 'READY' : lifecycle.getState(), (req, res) => resolvedServer.emit('request', req, res));
  return {
    app,
    server: resolvedServer,
    io,
    detachSocket: detach,
    config,
    safeConfig: redactConfig(config),
    businessConfig,
    healthProbe,
    lifecycle,
    readyPromise,
    workers: null
  };
}

export async function shutdown(runtime, signal = 'UNKNOWN') {
  if (runtime?._shutdownPromise) {
    return runtime._shutdownPromise;
  }

  const runShutdown = async () => {
    const shutdownGraceMs = Math.max(100, Number(runtime?.config?.http?.shutdownGraceMs) || 10_000);
    const shutdownDeadlineAt = Date.now() + shutdownGraceMs;
    const remainingBudgetMs = () => Math.max(1, shutdownDeadlineAt - Date.now());

    runtime?.lifecycle?.setState?.(LIFECYCLE_STATES.DRAINING, { reason: signal });

    // Close admission synchronously, then drain sockets, jobs and HTTP in parallel.
    const bound = async (promise, fallback) => {
      let timer;
      try {
        return await Promise.race([
          Promise.resolve(promise),
          new Promise(resolve => { timer = setTimeout(() => resolve(fallback), remainingBudgetMs()); })
        ]);
      } catch { return fallback; }
      finally { clearTimeout(timer); }
    };
    const closeServer = runtime?.server?.listening
      ? new Promise(resolve => {
          runtime.server.close(error => resolve(!error || error.code === 'ERR_SERVER_NOT_RUNNING'));
          runtime.server.closeIdleConnections?.();
        })
      : Promise.resolve(true);
    const workersDrain = bound(
      Promise.resolve().then(() => runtime?.workers?.stop?.({ timeoutMs: remainingBudgetMs() })),
      { drained: false, remaining: 1 }
    );
    const socketDrain = bound(
      Promise.resolve().then(() => runtime?.detachSocket?.()).then(() => true),
      false
    );
    const [httpClosed, workerOutcome, socketClosed] = await Promise.all([
      bound(closeServer, false), workersDrain, socketDrain
    ]);
    const workersResult = workerOutcome ?? { drained: true, remaining: 0 };
    if (!httpClosed) runtime?.server?.closeAllConnections?.();

    // Transactions drain only after ingress and workers have stopped producing them.
    const txResult = await bound(waitForActiveTransactions(remainingBudgetMs()), { drained: false, remaining: -1 });

    // Bound disconnect by the same deadline, without claiming a clean exit if it hangs.
    const databaseClosed = await bound(Promise.resolve().then(() =>
      (runtime?.disconnectDatabase ?? disconnectMongo)()).then(() => true), false);
    const clean = Boolean(httpClosed && socketClosed && workersResult.drained !== false && txResult.drained && databaseClosed);
    const forced = !clean;

    if (forced) {
      console.error({
        code: 'FORCED_SHUTDOWN',
        signal,
        httpClosed,
        remainingTransactions: txResult.remaining,
        remainingWorkers: workersResult.remaining ?? 0
      });
    }

    runtime?.lifecycle?.setState?.(LIFECYCLE_STATES.STOPPED, {
      reason: forced ? `${signal}:FORCED` : signal
    });

    return {
      stopped: true,
      signal,
      clean,
      forced,
      httpClosed,
      socketClosed,
      databaseClosed,
      remainingTransactions: txResult.remaining,
      remainingWorkers: workersResult.remaining ?? 0
    };
  };

  const promise = runShutdown();
  if (runtime && typeof runtime === 'object') {
    runtime._shutdownPromise = promise;
  }
  return promise;
}
