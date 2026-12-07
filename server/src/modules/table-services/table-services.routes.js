import { Router } from 'express';
import { employeeAuth } from '../../platform/auth/employee-auth.middleware.js';
import { requirePermission } from '../../platform/auth/permission.middleware.js';
import { asyncHandler } from '../../platform/http/async-handler.js';
import { idempotentAsyncHandler } from '../../platform/http/idempotent-handler.js';
import { createRateLimiter } from '../../platform/http/rate-limit.middleware.js';
import { validate } from '../../platform/http/validate.middleware.js';
import { AUTH_PERMISSIONS } from '../../shared/constants/auth.constants.js';
import { createGuestGuards } from '../table-experience/table-experience.middleware.js';
import {
  createTableServiceAdminController,
  createTableServiceGuestController
} from './table-services.controller.js';
import {
  acknowledgeBody,
  adminCancelBody,
  guestCancelBody,
  idParams,
  resolveBody,
  screenQuery,
  serviceBody
} from './table-services.validation.js';

export function createTableServiceGuestRouter(d) {
  const r = Router(),
    c = createTableServiceGuestController(d),
    guards = createGuestGuards(d),
    guestServiceLimiter = createRateLimiter({
      windowMs: 60_000,
      max: 20,
      keyGenerator: (req) => req.guestSession?._id || req.headers['x-table-token'] || req.ip
    });
  // Canonical table-experience routes
  r.get('/table-experience/services/active', guards.guest, asyncHandler(c.active));
  r.post(
    '/table-experience/services',
    guestServiceLimiter,
    validate({ body: serviceBody }),
    guards.guest,
    idempotentAsyncHandler('table-service.create', c.create)
  );
  r.post(
    '/table-experience/services/:id/cancel',
    guestServiceLimiter,
    validate({ params: idParams, body: guestCancelBody }),
    guards.guest,
    idempotentAsyncHandler('table-service.cancel', c.cancel)
  );
  // TSV-S07: RESTful route consistency aliases
  r.get('/table-services/active', guards.guest, asyncHandler(c.active));
  r.post(
    '/table-services',
    guestServiceLimiter,
    validate({ body: serviceBody }),
    guards.guest,
    idempotentAsyncHandler('table-service.create', c.create)
  );
  r.post(
    '/table-services/:id/cancel',
    guestServiceLimiter,
    validate({ params: idParams, body: guestCancelBody }),
    guards.guest,
    idempotentAsyncHandler('table-service.cancel', c.cancel)
  );
  return r;
}

export function createTableServiceAdminRouter(d) {
  const r = Router(),
    c = createTableServiceAdminController(d);
  r.use(employeeAuth(d.config, d.authDependencies));
  r.get(
    '/table-services-screen',
    requirePermission(AUTH_PERMISSIONS.TABLE_SERVICES_READ),
    validate({ query: screenQuery }),
    asyncHandler(c.screen)
  );
  r.get(
    '/table-service-requests/:id',
    requirePermission(AUTH_PERMISSIONS.TABLE_SERVICES_READ),
    validate({ params: idParams }),
    asyncHandler(c.details)
  );
  r.post(
    '/table-service-requests/:id/acknowledge',
    requirePermission(AUTH_PERMISSIONS.TABLE_SERVICES_MANAGE),
    validate({ params: idParams, body: acknowledgeBody }),
    idempotentAsyncHandler('table-service.acknowledge', c.acknowledge)
  );
  r.post(
    '/table-service-requests/:id/resolve',
    requirePermission(AUTH_PERMISSIONS.TABLE_SERVICES_MANAGE),
    validate({ params: idParams, body: resolveBody }),
    idempotentAsyncHandler('table-service.resolve', c.resolve)
  );
  // TSV-S16: Admin API route for explicitly cancelling false/mistaken service calls with reasons
  r.post(
    '/table-service-requests/:id/cancel',
    requirePermission(AUTH_PERMISSIONS.TABLE_SERVICES_MANAGE),
    validate({ params: idParams, body: adminCancelBody }),
    idempotentAsyncHandler('table-service.admin-cancel', c.adminCancel)
  );
  return r;
}
