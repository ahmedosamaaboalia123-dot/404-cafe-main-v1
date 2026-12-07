import { Router } from 'express';
import { employeeAuth } from '../../platform/auth/employee-auth.middleware.js';
import { requirePermission } from '../../platform/auth/permission.middleware.js';
import { asyncHandler } from '../../platform/http/async-handler.js';
import { idempotentAsyncHandler } from '../../platform/http/idempotent-handler.js';
import { validate } from '../../platform/http/validate.middleware.js';
import { AUTH_PERMISSIONS } from '../../shared/constants/auth.constants.js';
import { createPreparationController, sendRfc7807Problem } from './preparation.controller.js';
import {
  heartbeatBody,
  idParams,
  readyBody,
  readyItemParams,
  readyWholeBody,
  screenQuery
} from './preparation.validation.js';

export function createPreparationRouter(d) {
  const r = Router(),
    c = createPreparationController(d);
  r.use(employeeAuth(d.config, d.authDependencies));

  // Queries
  r.get(
    '/preparation-screen',
    requirePermission(AUTH_PERMISSIONS.PREPARATION_READ),
    asyncHandler(c.dashboard)
  );
  r.get(
    '/preparation/orders',
    requirePermission(AUTH_PERMISSIONS.PREPARATION_READ),
    validate({ query: screenQuery }),
    asyncHandler(c.screen)
  );
  r.get(
    '/preparation/orders/delta',
    requirePermission(AUTH_PERMISSIONS.PREPARATION_READ),
    asyncHandler(c.delta)
  );
  // PRP-F11: Aggregated item batches for peak queue preparation
  r.get(
    '/preparation/batch-summary',
    requirePermission(AUTH_PERMISSIONS.PREPARATION_READ),
    asyncHandler(c.batchSummary)
  );
  r.get(
    '/preparation/orders/:id',
    requirePermission(AUTH_PERMISSIONS.PREPARATION_READ),
    validate({ params: idParams }),
    asyncHandler(c.details)
  );
  r.get(
    '/preparation/stations/health',
    requirePermission(AUTH_PERMISSIONS.PREPARATION_READ),
    asyncHandler(c.stationsHealth)
  );

  // PRP-S07: Station Identity Token Generation
  r.post(
    '/preparation/stations/token',
    requirePermission(AUTH_PERMISSIONS.PREPARATION_READ),
    asyncHandler(c.stationToken)
  );

  // Commands - PRP-S09: Unidirectional ordersPort actions owned by Preparation module
  r.post(
    '/preparation/order-items/:itemId/ready',
    requirePermission(AUTH_PERMISSIONS.PREPARATION_UPDATE),
    validate({ params: readyItemParams, body: readyBody }),
    idempotentAsyncHandler('orders.item-ready', c.markItemReady)
  );
  r.post(
    '/preparation/orders/:id/ready-all',
    requirePermission(AUTH_PERMISSIONS.PREPARATION_UPDATE),
    validate({ params: idParams, body: readyWholeBody }),
    idempotentAsyncHandler('orders.ready-all', c.markWholeReady)
  );

  // PRP-F04 & PRP-D15: Item-by-item preparation revert / undo
  r.post(
    '/preparation/order-items/:itemId/revert',
    requirePermission(AUTH_PERMISSIONS.PREPARATION_UPDATE),
    validate({ params: readyItemParams }),
    idempotentAsyncHandler('orders.item-revert', c.revertItemReady)
  );

  // PRP-F08 & PRP-D15: Whole order preparation revert / undo to preparing queue
  r.post(
    '/preparation/orders/:id/revert',
    requirePermission(AUTH_PERMISSIONS.PREPARATION_UPDATE),
    validate({ params: idParams }),
    idempotentAsyncHandler('orders.revert', c.revertWholeReady)
  );

  // Telemetry - PRP-S18: Station heartbeat pulse
  r.post(
    '/preparation/stations/heartbeat',
    requirePermission(AUTH_PERMISSIONS.PREPARATION_READ),
    validate({ body: heartbeatBody }),
    asyncHandler(c.heartbeat)
  );

  // PRP-S20: RFC 7807 Problem Details error boundary middleware
  r.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    return sendRfc7807Problem(err, req, res);
  });

  return r;
}
