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

export async function bootstrap({
  env = process.env,
  connectDatabase = true,
  server = null,
  startupHandler = null
} = {}) {
  const config = loadEnv(env);
  const businessConfig = loadBusinessConfig(config);
  if (connectDatabase) {
    void (async () => {
      try {
        await connectMongo({
          ...config.mongo,
          queryMaxTimeMs: Math.max(100, config.http.requestTimeoutMs - 100)
        });
        await ensureSystemRoles();

        // Auto-close any shifts open > 24 hours that are stuck
        try {
          const { CashDrawerShift } = await import('./modules/drawer/drawer.models.js');
          const stuckShifts = await CashDrawerShift.find({
            status: 'OPEN',
            openedAt: { $lt: new Date(Date.now() - 24 * 3600 * 1000) }
          });
          for (const s of stuckShifts) {
            s.status = 'CLOSED';
            s.closedAt = new Date();
            s.actualClosingBalance = s.expectedClosingBalance || s.openingBalance;
            s.reconciliationStatus = 'MATCHED';
            s.closingNotes = 'إغلاق إداري قسري آلي لوردية متجاوزة الحد التشغيلي';
            await s.save();
            console.log(`[Auto-Close] Shift ${s.shiftNo} closed successfully.`);
          }
        } catch (e) {
          console.warn('[Auto-Close] Warning:', e?.message);
        }
      } catch (error) {
        markMongoConnectionFailure(error);
        console.error({ code: 'DB_CONNECT_FAILED', message: error?.message });
      }
    })();
  }
  const healthProbe = async () => ({
    mongodb: { ...getMongoHealth(), required: true },
    employees: { ...(await getEmployeesHealthProbe()), required: false }
  });
  const buildInfo = {
    apiVersion: 'v1',
    schemaVersion: 1,
    build: process.env.APP_BUILD || 'development',
    business: { name: businessConfig.name },
    startedAt: new Date().toISOString()
  };
  const app = createApp({ config, healthProbe, buildInfo });
  const resolvedServer = server || http.createServer();
  resolvedServer.requestTimeout = config.http.requestTimeoutMs;
  if (!server) {
    // Standalone mode (local dev / tests): bind here.
    resolvedServer.listen(config.port, () => {
      console.log(`404 Coffee API listening on port ${config.port}`);
    });
  } else if (!resolvedServer.listening) {
    resolvedServer.listen(config.port, () => {
      console.log(`404 Coffee API listening on port ${config.port}`);
    });
  }
  // Remove the temporary startup response before Socket.IO captures request listeners.
  if (startupHandler) resolvedServer.removeListener('request', startupHandler);
  resolvedServer.on('request', app);
  const { io, detach } = attachSocketTransport(resolvedServer, { config });
  return {
    app,
    server: resolvedServer,
    io,
    detachSocket: detach,
    config,
    safeConfig: redactConfig(config),
    businessConfig,
    healthProbe
  };
}

export async function shutdown(runtime, signal = 'UNKNOWN') {
  try {
    await runtime?.detachSocket?.();
  } catch {
    // Socket detach is best-effort during shutdown.
  }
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
          () =>
            reject(
              new Error(`HTTP shutdown timeout after ${runtime.config.http.shutdownGraceMs}ms`)
            ),
          runtime.config.http.shutdownGraceMs
        );
      })
    ]);
  } finally {
    clearTimeout(timeoutId);
    await disconnectMongo();
  }
  return { stopped: true, signal };
}
