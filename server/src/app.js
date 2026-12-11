import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { errorHandler, notFoundHandler } from './platform/http/error-handler.js';
import { requestIdMiddleware } from './platform/http/request-id.js';
import { requestPerformance } from './platform/http/request-performance.js';
import { responseTimeout } from './platform/http/response-timeout.js';
import { createLifecycleGate } from './platform/runtime/lifecycle.js';
import { createHealthRouter } from './routes/health.routes.js';
import { createV1Router } from './routes/v1.routes.js';
import { createBackupRouter } from './platform/backup/backup.routes.js';

export function createApp({ config, healthProbe, buildInfo, authDependencies, lifecycle = null }) {
  const app = express();
  app.disable('x-powered-by');
  // Never trust forwarded addresses by default or by hop count.
  app.set('trust proxy', config.http.trustedProxies?.length ? config.http.trustedProxies : false);
  // DEP-04: Strict production security headers via Helmet
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      hsts: {
        maxAge: 31536000,
        includeSubDomains: true,
        preload: true
      },
      frameguard: { action: 'deny' },
      noSniff: true
    })
  );
  app.use(cors((req, callback) => callback(null, {
    origin: config.http.corsOrigins,
    credentials: req.path === config.apiBasePath + '/auth/login' || req.path === config.apiBasePath + '/auth/refresh' || req.path === config.apiBasePath + '/auth/logout',
    maxAge: 600
  })));
  app.use((req, res, next) => {
    const path = req.path;
    const isApiRequest = path === config.apiBasePath || path.startsWith(`${config.apiBasePath}/`);
    const isHealthRequest = path === '/health' || path.startsWith('/health/');
    if (isApiRequest || isHealthRequest) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Surrogate-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  });
  app.use(compression());
  app.use(requestIdMiddleware);
  app.use(requestPerformance({ slowMs: 500 }));
  app.use(responseTimeout(config.http.requestTimeoutMs));
  app.use(createHealthRouter({ healthProbe, buildInfo, lifecycle }));
  if (lifecycle) app.use(createLifecycleGate(lifecycle));
  app.use(express.json({ limit: '256kb', strict: true }));
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));
  app.use(config.apiBasePath, createV1Router({ config }));
  app.use(config.apiBasePath, createBackupRouter({ config, authDependencies }));
  const staticRoot = process.env.STATIC_ROOT;
  if (staticRoot) {
    app.use(express.static(path.resolve(staticRoot), { index: false }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (
        req.path === '/api' || req.path.startsWith('/api/') ||
        req.path === '/health' || req.path.startsWith('/health/') ||
        req.path === '/system' || req.path.startsWith('/system/')
      ) return next();
      return res.sendFile('index.html', { root: path.resolve(staticRoot) });
    });
  }
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
