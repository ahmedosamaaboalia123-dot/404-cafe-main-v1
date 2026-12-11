import { Router } from 'express';
import { durableRateMiddleware } from '../../platform/http/durable-rate-limit.js';
import { normalizeName } from '../../shared/utils/normalize-name.js';
import { asyncHandler } from '../../platform/http/async-handler.js';
import { validate } from '../../platform/http/validate.middleware.js';
import { createAuthController } from './auth.controller.js';
import { loginBody, logoutBody, refreshBody } from './auth.validation.js';

export function createAuthRouter(dependencies) {
  const router = Router();
  const controller = createAuthController(dependencies);
  const byIp = req => req.ip ?? 'unknown';
  const rate = (scope, key) => durableRateMiddleware(scope, key, dependencies.rateLimiters?.[scope]);
  router.post('/login', rate('auth-login-ip', byIp), validate({ body: loginBody }),
    rate('auth-login-name', req => normalizeName(req.validated.body.name)), asyncHandler(controller.login));
  router.post('/refresh', rate('auth-refresh', byIp), validate({ body: refreshBody }), asyncHandler(controller.refresh));
  router.post('/logout', rate('auth-logout', byIp), validate({ body: logoutBody }), asyncHandler(controller.logout));
  return router;
}
