// Pure policy helpers; database lifecycle stays in transaction.js.
export function isProductionRuntime(context = {}, options = {}, environment = process.env.NODE_ENV) {
  return [environment, context.environment, options.environment].includes('production');
}

export function resolveTransactionScope(request = {}, context = {}, options = {}) {
  const parent = request.session;
  const explicit = context.session;
  const sessionConflict = parent != null && explicit !== undefined && explicit !== parent;
  const session = explicit !== undefined ? explicit : parent;
  const deadlines = [request.deadlineAt, context.deadlineAt, options.deadlineAt]
    .filter((value) => typeof value === 'number' && Number.isFinite(value));
  const signals = [...new Set([request.signal, context.signal, options.signal].filter(Boolean))];
  return {
    session,
    sessionConflict,
    deadlineAt: deadlines.length ? Math.min(...deadlines) : null,
    signal: signals.length > 1 ? globalThis.AbortSignal.any(signals) : (signals[0] ?? null),
    protectedMutation: request.isProtectedMutation === true || request.protectedMutation === true ||
      context.protectedMutation === true || options.protectedMutation === true
  };
}

export function canUseStandaloneFallback(context, options, scope, callbackInvocations, environment) {
  return !isProductionRuntime(context, options, environment) &&
    !scope.protectedMutation && callbackInvocations === 0 &&
    options.allowStandaloneFallback === true;
}

export function isStandaloneTopologyTransactionError(error) {
  const message = String(error?.message ?? '').toLowerCase();
  return message.includes('transaction numbers are only allowed on a replica set member or mongos') ||
    ((error?.code === 20 || error?.codeName === 'IllegalOperation') &&
      message.includes('transaction numbers are only allowed on a replica set')) ||
    message.includes('transactions are not supported');
}
