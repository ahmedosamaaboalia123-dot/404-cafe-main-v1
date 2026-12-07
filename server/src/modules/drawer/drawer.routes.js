import { Router } from 'express';
import { employeeAuth } from '../../platform/auth/employee-auth.middleware.js';
import { requirePermission } from '../../platform/auth/permission.middleware.js';
import { asyncHandler } from '../../platform/http/async-handler.js';
import { idempotentAsyncHandler } from '../../platform/http/idempotent-handler.js';
import { validate } from '../../platform/http/validate.middleware.js';
import { AUTH_PERMISSIONS } from '../../shared/constants/auth.constants.js';
import { createDrawerController } from './drawer.controller.js';
import {
  closeBody,
  idParams,
  txParams,
  listQuery,
  listTransactionsQuery,
  movementBody,
  openBody
} from './drawer.validation.js';
export function createDrawerRouter(d) {
  const r = Router(),
    c = createDrawerController(d);
  r.use(employeeAuth(d.config, d.authDependencies));
  r.get(
    '/cash-drawer-screen',
    requirePermission(AUTH_PERMISSIONS.DRAWER_READ),
    asyncHandler(c.screen)
  );
  r.get(
    '/cash-drawer-shifts/:id/transactions',
    requirePermission(AUTH_PERMISSIONS.DRAWER_READ),
    validate({ params: idParams, query: listTransactionsQuery }),
    asyncHandler(c.transactions)
  );
  r.get(
    '/cash-drawer-shifts/:id/alerts',
    requirePermission(AUTH_PERMISSIONS.DRAWER_READ),
    validate({ params: idParams, query: listQuery.pick({ page: true, limit: true }) }),
    asyncHandler(c.alerts)
  );
  r.get(
    '/cash-drawer-shifts',
    requirePermission(AUTH_PERMISSIONS.DRAWER_READ),
    validate({ query: listQuery }),
    asyncHandler(c.list)
  );
  r.post(
    '/cash-drawer-shifts',
    requirePermission(AUTH_PERMISSIONS.DRAWER_OPEN),
    validate({ body: openBody }),
    idempotentAsyncHandler('drawer.open', c.open)
  );
  r.get(
    '/cash-drawer-shifts/:id',
    requirePermission(AUTH_PERMISSIONS.DRAWER_READ),
    validate({ params: idParams }),
    asyncHandler(c.details)
  );
  r.post(
    '/cash-drawer-shifts/:id/cash-in',
    requirePermission(AUTH_PERMISSIONS.DRAWER_MOVE),
    validate({ params: idParams, body: movementBody }),
    idempotentAsyncHandler('drawer.cash-in', c.cashIn)
  );
  r.post(
    '/cash-drawer-shifts/:id/cash-out',
    requirePermission(AUTH_PERMISSIONS.DRAWER_MOVE),
    validate({ params: idParams, body: movementBody }),
    idempotentAsyncHandler('drawer.cash-out', c.cashOut)
  );
  r.post(
    '/cash-drawer-shifts/:id/close',
    requirePermission(AUTH_PERMISSIONS.DRAWER_CLOSE),
    validate({ params: idParams, body: closeBody }),
    idempotentAsyncHandler('drawer.close', c.close)
  );
  r.get(
    '/cash-drawer-shifts/:id/print-data',
    requirePermission(AUTH_PERMISSIONS.DRAWER_READ),
    validate({ params: idParams }),
    asyncHandler(c.print)
  );
  // DRW-08 & DRW-S08: Instant Thermal Voucher Print Routes
  r.get(
    '/cash-drawer-shifts/:id/transactions/:txId/print',
    requirePermission(AUTH_PERMISSIONS.DRAWER_READ),
    validate({ params: txParams }),
    asyncHandler(c.movementPrint)
  );
  r.get(
    '/cash-drawer-transactions/:id/voucher',
    requirePermission(AUTH_PERMISSIONS.DRAWER_READ),
    validate({ params: idParams }),
    asyncHandler(c.movementPrint)
  );
  // DRW-S08 cross-module: ESC/POS Drawer Kick Trigger
  r.post(
    '/cash-drawer/kick',
    requirePermission(AUTH_PERMISSIONS.DRAWER_MOVE),
    asyncHandler(c.kickDrawer)
  );
  r.get(
    '/cash-drawer-shifts/:id/kpis',
    requirePermission(AUTH_PERMISSIONS.DRAWER_READ),
    validate({ params: idParams }),
    asyncHandler(c.kpis)
  );
  // DRW-S12: Drawer Financial Invariants Health Watchdog Probe
  r.get(
    '/cash-drawer/health',
    requirePermission(AUTH_PERMISSIONS.DRAWER_READ),
    asyncHandler(c.health)
  );
  return r;
}
