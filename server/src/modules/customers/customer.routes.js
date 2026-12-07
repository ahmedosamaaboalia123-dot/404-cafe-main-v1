import { Router } from 'express';
import { employeeAuth } from '../../platform/auth/employee-auth.middleware.js';
import { requirePermission } from '../../platform/auth/permission.middleware.js';
import { asyncHandler } from '../../platform/http/async-handler.js';
import { validate } from '../../platform/http/validate.middleware.js';
import { idempotencyContext } from '../../platform/http/idempotency.middleware.js';
import { AUTH_PERMISSIONS } from '../../shared/constants/auth.constants.js';
import { createCustomerController } from './customer.controller.js';
import {
  createBody,
  detailQuery,
  templateUpdateBody,
  idParams,
  screenQuery,
  updateBody
  ,templateBody, marketingMessageBody
} from './customer.validation.js';

export function createCustomerRouter(d) {
  const r = Router(),
    c = createCustomerController(d);
  r.use(employeeAuth(d.config, d.authDependencies));
  r.get(
    '/customers-screen',
    requirePermission(AUTH_PERMISSIONS.CUSTOMERS_READ),
    validate({ query: screenQuery }),
    asyncHandler(c.screen)
  );
  r.post(
    '/customers',
    requirePermission(AUTH_PERMISSIONS.CUSTOMERS_MANAGE),
    validate({ body: createBody }),
    asyncHandler(c.create)
  );
  r.get('/customer-marketing/templates', requirePermission(AUTH_PERMISSIONS.CUSTOMERS_READ), asyncHandler(c.marketingTemplates));
  r.post('/customer-marketing/templates', requirePermission(AUTH_PERMISSIONS.CUSTOMERS_MANAGE), validate({ body: templateBody }), asyncHandler(c.createMarketingTemplate));
  r.patch('/customer-marketing/templates/:id', requirePermission(AUTH_PERMISSIONS.CUSTOMERS_MANAGE), validate({ params: idParams, body: templateUpdateBody }), asyncHandler(c.updateMarketingTemplate));
  r.get(
    '/customers/:id',
    requirePermission(AUTH_PERMISSIONS.CUSTOMERS_READ),
    validate({ params: idParams, query: detailQuery }),
    asyncHandler(c.details)
  );
  r.patch(
    '/customers/:id',
    requirePermission(AUTH_PERMISSIONS.CUSTOMERS_MANAGE),
    idempotencyContext('customers.update'),
    validate({ params: idParams, body: updateBody }),
    asyncHandler(c.update)
  );
  r.post('/customers/:id/marketing-messages', requirePermission(AUTH_PERMISSIONS.CUSTOMERS_MANAGE), validate({ params: idParams, body: marketingMessageBody }), asyncHandler(c.recordMarketingMessage));
  return r;
}
