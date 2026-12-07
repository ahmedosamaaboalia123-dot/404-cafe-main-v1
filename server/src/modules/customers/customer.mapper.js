import { toApiString } from '../../platform/database/decimal.js';

export const customerDto = (customer) => ({
  id: String(customer._id),
  name: customer.name,
  phone: customer.phone,
  email: customer.email ?? null,
  address: customer.address ?? null,
  notes: customer.notes ?? null,
  status: customer.status,
  blockReason: customer.blockReason ?? null,
  orderCount: customer.orderCount,
  completedOrderCount: customer.completedOrderCount,
  lifetimeValue: toApiString(customer.lifetimeValue ?? '0'),
  lastOrderAt: customer.lastOrderAt ?? null,
  acquisitionSource: customer.acquisitionSource ?? 'WALK_IN',
  socialLinks: Array.isArray(customer.socialLinks) ? customer.socialLinks : [],
  version: customer.version ?? 0
});
