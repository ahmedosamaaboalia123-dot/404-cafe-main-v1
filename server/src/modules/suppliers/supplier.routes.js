import { Router } from 'express';
import { employeeAuth } from '../../platform/auth/employee-auth.middleware.js';
import { requirePermission } from '../../platform/auth/permission.middleware.js';
import { asyncHandler } from '../../platform/http/async-handler.js';
import { idempotentAsyncHandler } from '../../platform/http/idempotent-handler.js';
import { validate } from '../../platform/http/validate.middleware.js';
import { AUTH_PERMISSIONS } from '../../shared/constants/auth.constants.js';
import { createSupplierController } from './supplier.controller.js';
import {
  archiveSupplierBody,
  createEntryBody,
  createSupplierBody,
  deleteEntryBody,
  deleteSupplierBody,
  entriesQuery,
  supplierIdParams,
  suppliersQuery,
  updateEntryBody,
  updateSupplierBody
} from './supplier.validation.js';

export function createSupplierRouter(dependencies) {
  const router = Router();
  const controller = createSupplierController(dependencies);
  router.use(employeeAuth(dependencies.config, dependencies.authDependencies));

  router.get(
    '/suppliers-screen',
    requirePermission(AUTH_PERMISSIONS.SUPPLIERS_READ),
    validate({ query: suppliersQuery }),
    asyncHandler(controller.screen)
  );

  router.get(
    '/suppliers-options',
    requirePermission(AUTH_PERMISSIONS.SUPPLIERS_READ),
    asyncHandler(controller.options)
  );

  router.post(
    '/suppliers',
    requirePermission(AUTH_PERMISSIONS.SUPPLIERS_CREATE),
    validate({ body: createSupplierBody }),
    idempotentAsyncHandler('suppliers.create', controller.create)
  );

  router.get(
    '/suppliers/:id',
    requirePermission(AUTH_PERMISSIONS.SUPPLIERS_READ),
    validate({ params: supplierIdParams }),
    asyncHandler(controller.details)
  );

  router.patch(
    '/suppliers/:id',
    requirePermission(AUTH_PERMISSIONS.SUPPLIERS_UPDATE),
    validate({ params: supplierIdParams, body: updateSupplierBody }),
    asyncHandler(controller.update)
  );

  router.post(
    '/suppliers/:id/archive',
    requirePermission(AUTH_PERMISSIONS.SUPPLIERS_UPDATE),
    validate({ params: supplierIdParams, body: archiveSupplierBody }),
    idempotentAsyncHandler('suppliers.archive', controller.archiveSupplier)
  );

  router.post(
    '/suppliers/:id/unarchive',
    requirePermission(AUTH_PERMISSIONS.SUPPLIERS_UPDATE),
    validate({ params: supplierIdParams, body: archiveSupplierBody }),
    idempotentAsyncHandler('suppliers.unarchive', controller.unarchiveSupplier)
  );

  router.delete(
    '/suppliers/:id',
    requirePermission(AUTH_PERMISSIONS.SUPPLIERS_UPDATE),
    validate({ params: supplierIdParams, body: deleteSupplierBody }),
    idempotentAsyncHandler('suppliers.delete', controller.deleteSupplier)
  );

  router.post(
    '/suppliers/:id/account-entries',
    requirePermission(AUTH_PERMISSIONS.SUPPLIERS_ACCOUNT_WRITE),
    validate({ params: supplierIdParams, body: createEntryBody }),
    idempotentAsyncHandler('suppliers.entry', controller.createEntry)
  );

  router.patch(
    '/supplier-account-entries/:id',
    requirePermission(AUTH_PERMISSIONS.SUPPLIERS_ACCOUNT_WRITE),
    validate({ params: supplierIdParams, body: updateEntryBody }),
    idempotentAsyncHandler('suppliers.update-entry', controller.updateEntry)
  );

  router.delete(
    '/supplier-account-entries/:id',
    requirePermission(AUTH_PERMISSIONS.SUPPLIERS_ACCOUNT_WRITE),
    validate({ params: supplierIdParams, body: deleteEntryBody }),
    idempotentAsyncHandler('suppliers.delete-entry', controller.deleteEntry)
  );

  router.get(
    '/suppliers/:id/account-entries',
    requirePermission(AUTH_PERMISSIONS.SUPPLIERS_READ),
    validate({ params: supplierIdParams, query: entriesQuery }),
    asyncHandler(controller.entries)
  );

  return router;
}
