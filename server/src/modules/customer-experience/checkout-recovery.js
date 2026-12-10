import { createHash } from 'node:crypto';
import { getOperationResult } from '../../platform/idempotency/idempotency.service.js';

// The random checkout key is a possession credential, combined with the original
// validated phone. Never return saved payloads, customer details or access tokens.
export async function inspectCheckoutRecovery({ phone, recoveryToken }, context = {}) {
  const actorId = 'public:' + createHash('sha256').update(phone).digest('hex');
  const operation = await getOperationResult({ actorId, scope: 'public-orders.create', key: recoveryToken }, context);
  if (!operation) return { status: 'UNKNOWN_OUTCOME', classification: 'INSUFFICIENT_EVIDENCE' };
  if (operation.status === 'COMPLETED') {
    return {
      status: 'COMPLETED',
      classification: 'CONFIRMED_COMPLETED',
      orderNumber: operation.resourceRefs?.publicOrderNumber ?? operation.responsePayload?.data?.order?.publicOrderNumber ?? null
    };
  }
  if (operation.status === 'FAILED' && ['NOT_STARTED', 'TRANSACTION_ABORTED'].includes(operation.failureProof)) {
    return { status: 'FAILED', classification: 'CONFIRMED_ROLLED_BACK' };
  }
  return { status: 'UNKNOWN_OUTCOME', classification: 'INSUFFICIENT_EVIDENCE' };
}
