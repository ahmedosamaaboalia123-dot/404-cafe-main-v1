import { createDrawerRouter } from './drawer.routes.js';
import { createDrawerController } from './drawer.controller.js';
import * as drawerPublicService from './drawer.public-service.js';
import * as drawerService from './drawer.service.js';
import * as drawerReceiptAdapter from './drawer-receipt.adapter.js';
import {
  CashDrawerShift,
  CashDrawerTransaction,
  DrawerShiftAlert
} from './drawer.models.js';

/**
 * DRW-S10: Drawer Bounded Context Definition & DI Container
 * Establishes Domain-Driven Design boundaries and exposes standard interfaces.
 */
export const DrawerModule = Object.freeze({
  name: 'CASH_DRAWER_SHIFTS',
  version: '2.0.0',
  description: 'إدارة الخزينة والدرج والورديات والمدفوعات المتعددة والأمان المالي',
  boundedContext: 'Treasury & Cash Flow',
  router: createDrawerRouter,
  controller: createDrawerController,
  service: drawerPublicService,
  internalService: drawerService,
  receiptAdapter: drawerReceiptAdapter,
  models: {
    CashDrawerShift,
    CashDrawerTransaction,
    DrawerShiftAlert,
    CashDrawerAlert: DrawerShiftAlert
  }
});

export default DrawerModule;
