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
  const resolvedServer = server || http.createServer();
  resolvedServer.requestTimeout = config.http.requestTimeoutMs;
  if (!server) {
    // Standalone mode (local dev / tests): bind here.
    resolvedServer.listen(config.port, () => {
      console.log(`404 Coffee API listening on port ${config.port}`);
    });
  } else if (!resolvedServer.listening && !lifecycle.isDraining()) {
    resolvedServer.listen(config.port, () => {
      console.log(`404 Coffee API listening on port ${config.port}`);
    });
  }
  // Do not expose the business API or socket transport until readiness completes.
  const ready = await readyPromise;
  if (!ready && !server) {
    resolvedServer.on('request', app);
  }
  if (ready && startupHandler) resolvedServer.removeListener('request', startupHandler);
  if (ready) resolvedServer.on('request', app);
  const { io, detach } = ready
    ? (startupDependencies.attachSocketTransport ?? attachSocketTransport)(resolvedServer, { config, lifecycle })
    : { io: null, detach: async () => {} };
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
    const remainingBudgetMs = () => Math.max(25, shutdownDeadlineAt - Date.now());

    runtime?.lifecycle?.setState?.(LIFECYCLE_STATES.DRAINING, { reason: signal });

    // 1. Stop background workers and drain active jobs within shared shutdown budget
    let workersResult = { drained: true, remaining: 0 };
    try {
      const res = await runtime?.workers?.stop?.({ timeoutMs: remainingBudgetMs() });
      if (res && typeof res === 'object') workersResult = res;
    } catch {
      workersResult = { drained: false, remaining: 1 };
    }

    // 2. Detach Socket.IO transport
    try {
      await runtime?.detachSocket?.();
    } catch {
      // Socket detach is best-effort during shutdown.
    }

    // 3. Stop accepting new HTTP connections and drain in-flight requests within remaining budget
    let httpClosed = true;
    const closeServer = runtime?.server?.listening
      ? new Promise((resolve, reject) =>
          runtime.server.close((error) => (error ? reject(error) : resolve()))
        )
      : Promise.resolve();
    let timeoutId;
    try {
      await Promise.race([
        closeServer,
        new Promise((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error(`HTTP shutdown timeout after ${shutdownGraceMs}ms`)),
            remainingBudgetMs()
          );
          timeoutId.unref?.();
        })
      ]);
    } catch {
      httpClosed = false;
    } finally {
      clearTimeout(timeoutId);
    }

    // 4. Wait for active database transactions within remaining shared budget
    const txResult = await waitForActiveTransactions(remainingBudgetMs()).catch(() => ({
      drained: false,
      remaining: -1
    }));

    const clean = Boolean(httpClosed && workersResult.drained !== false && txResult.drained);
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

    // 5. Disconnect MongoDB last (only once)
    try {
      await disconnectMongo();
    } finally {
      runtime?.lifecycle?.setState?.(LIFECYCLE_STATES.STOPPED, {
        reason: forced ? `${signal}:FORCED` : signal
      });
    }

    return {
      stopped: true,
      signal,
      clean,
      forced,
      httpClosed,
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
