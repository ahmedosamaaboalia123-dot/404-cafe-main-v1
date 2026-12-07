import { CustomerAccessSession } from './customer-experience.models.js';

export async function reassignCustomerSessions(sourceId, targetId, context = {}) {
  if (!sourceId || !targetId) return { modifiedCount: 0 };
  const sessionModel = context.CustomerAccessSession ?? CustomerAccessSession;
  return sessionModel.updateMany(
    { customerId: sourceId },
    { $set: { customerId: targetId } },
    context.session ? { session: context.session } : undefined
  );
}

export {
  ACTION_TOKEN_DAYS,
  ACCESS_SESSION_DAYS,
  READ_TOKEN_DAYS,
  addItemsUsingActionToken,
  confirmCustomerReceipt,
  createCustomerAccessSession,
  createPublicOrder,
  getCustomerOrderHistory,
  issueOrderCredentials,
  lookupPublicOrder,
  maskPhone,
  requestOrderCancellation,
  submitPublicReview
} from './customer-experience.service.js';
export { getPublicTracking } from './customer-experience.queries.js';
export {
  createLookupRateLimiter,
  createPublicGuards,
  lookupRateLimiter,
  resolveAccessSession,
  resolveActionCredential,
  resolveReadCredential
} from './customer-experience.middleware.js';
