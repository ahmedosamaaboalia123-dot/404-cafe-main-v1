import { getRequestContext } from '../context/request-context.js';
import { isProductionRuntime, resolveTransactionScope } from './transaction-policy.js';

// Audit, outbox and sequence writes must share the owning business transaction.
// A caller cannot replace or explicitly null an ambient active session.
export function resolvePersistenceContext(context = {}, { required = false } = {}) {
  const scope = resolveTransactionScope(getRequestContext(), context);
  const session = scope.session;
  const fail = (message) => {
    throw Object.assign(new Error(message), { code: 'PERSISTENCE_TRANSACTION_INVALID' });
  };
  if (scope.sessionConflict) fail('Cannot override the inherited transaction session');
  if (session != null) {
    const testStub = process.env.NODE_ENV === 'test' && !isProductionRuntime(context) &&
      typeof session === 'object' && Object.keys(session).length === 0;
    if (session.hasEnded === true || (!testStub &&
        (typeof session.inTransaction !== 'function' || !session.inTransaction()))) {
      fail('Persistence requires an active transaction session');
    }
  } else if (required || scope.protectedMutation) {
    fail('Persistence must be written inside the business transaction');
  }
  return { ...context, session, protectedMutation: scope.protectedMutation };
}
