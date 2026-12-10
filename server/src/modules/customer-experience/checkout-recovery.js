import { createHash } from 'node:crypto';
import { getOperationResult, acknowledgeOperationOutcome } from '../../platform/idempotency/idempotency.service.js';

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


const ACTION_SCOPES = new Set(['public-orders.append', 'public-orders.cancel', 'public-orders.receive', 'public-orders.review']);

export async function inspectPublicOrderAction({ orderId, scope, recoveryToken, acknowledge }, context = {}) {
  if (!orderId || !ACTION_SCOPES.has(scope)) return { status: 'UNKNOWN_OUTCOME', classification: 'INSUFFICIENT_EVIDENCE' };
  const actorId = 'public:' + createHash('sha256').update(String(orderId)).digest('hex');
  if (acknowledge) return acknowledgeOperationOutcome({ actorId, scope, key: recoveryToken }, context);
  const operation = await getOperationResult({ actorId, scope, key: recoveryToken }, context);
  if (operation?.status === 'COMPLETED') return { status: 'COMPLETED', classification: 'CONFIRMED_COMPLETED' };
  if (operation?.status === 'FAILED' && ['NOT_STARTED', 'TRANSACTION_ABORTED'].includes(operation.failureProof)) {
    return { status: 'FAILED', classification: 'CONFIRMED_ROLLED_BACK' };
  }
  return { status: 'UNKNOWN_OUTCOME', classification: 'INSUFFICIENT_EVIDENCE' };
}
