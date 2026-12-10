const STORAGE_PREFIX = "caffee_404_ops_v2:";
const TERMINAL_RETENTION_MS = 24 * 60 * 60 * 1000;

export const OPERATION_STATES = Object.freeze({
  PREPARED: "PREPARED",
  SUBMITTING: "SUBMITTING",
  PROCESSING: "PROCESSING",
  UNKNOWN_OUTCOME: "UNKNOWN_OUTCOME",
  CONFIRMED_COMPLETED: "CONFIRMED_COMPLETED",
  CONFIRMED_FAILED: "CONFIRMED_FAILED",
});

const TERMINAL_STATES = new Set([
  OPERATION_STATES.CONFIRMED_COMPLETED,
  OPERATION_STATES.CONFIRMED_FAILED,
]);

let activePrincipalId = "anonymous";
let principalEpoch = 0;
const attempts = new Map();

const randomKey = () =>
  globalThis.crypto?.randomUUID?.() ||
  `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function resolvePersistentStorage() {
  try {
    if (globalThis.localStorage) {
      return { store: globalThis.localStorage, mode: "localStorage" };
    }
  } catch {
    // Fall through to sessionStorage
  }
  try {
    if (globalThis.sessionStorage) {
      return { store: globalThis.sessionStorage, mode: "sessionStorage" };
    }
  } catch {
    // No browser storage available
  }
  return { store: null, mode: "memory" };
}

export function getOperationStorageMode() {
  return resolvePersistentStorage().mode;
}

function storageKeyFor(principalId) {
  return `${STORAGE_PREFIX}${principalId || "anonymous"}`;
}

function resolveLogicalId(scope, intentId) {
  if (!scope) throw new TypeError("Operation scope is required");
  return intentId ? `${scope}::${String(intentId)}` : String(scope);
}

export function createIntentScope(scope, intentId) {
  return resolveLogicalId(scope, intentId || randomKey());
}

function hydrateFromStorage(principalId = activePrincipalId) {
  attempts.clear();
  const { store } = resolvePersistentStorage();
  if (!store) return;
  try {
    const raw = store.getItem(storageKeyFor(principalId));
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    const now = Date.now();
    let prunedTerminal = false;
    for (const [logicalId, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry.key !== "string" || !entry.key) continue;
      const state = entry.state || (entry.unknownOutcome ? OPERATION_STATES.UNKNOWN_OUTCOME : OPERATION_STATES.PREPARED);
      // P01-F04: NEVER discard unresolved operations based on age; only prune old terminal records.
      if (TERMINAL_STATES.has(state) && entry.updatedAt && now - entry.updatedAt > TERMINAL_RETENTION_MS) {
        prunedTerminal = true;
        continue;
      }
      attempts.set(logicalId, {
        logicalId,
        scope: entry.scope || logicalId,
        key: entry.key,
        state,
        createdAt: entry.createdAt || now,
        updatedAt: entry.updatedAt || entry.createdAt || now,
        resourceRef: entry.resourceRef ?? null,
        unknownOutcome: state === OPERATION_STATES.UNKNOWN_OUTCOME || Boolean(entry.unknownOutcome),
      });
    }
    if (prunedTerminal) persistToStorage(principalId);
  } catch {
    // Ignore corrupted storage payloads
  }
}

function persistToStorage(principalId = activePrincipalId, changedIds = null) {
  const { store } = resolvePersistentStorage();
  if (!store) return;
  try {
    const storageKey = storageKeyFor(principalId);
    const serialized = Object.create(null);
    if (changedIds) {
      Object.assign(serialized, JSON.parse(store.getItem(storageKey) || "{}"));
      for (const logicalId of changedIds) delete serialized[logicalId];
    }
    for (const [logicalId, entry] of attempts.entries()) {
      if (changedIds && !changedIds.includes(logicalId)) continue;
      // Persist ONLY minimal safe recovery metadata (never tokens, passwords, or request bodies)
      serialized[logicalId] = {
        scope: entry.scope,
        key: entry.key,
        state: entry.state,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
        resourceRef: entry.resourceRef ?? null,
        unknownOutcome: entry.state === OPERATION_STATES.UNKNOWN_OUTCOME,
      };
    }
    if (Object.keys(serialized).length) store.setItem(storageKey, JSON.stringify(serialized));
    else store.removeItem(storageKey);
  } catch {
    // Ignore storage quota/availability errors
  }
}

hydrateFromStorage(activePrincipalId);

export function setOperationPrincipal(principalId) {
  const nextPrincipal = String(principalId || "anonymous");
  if (nextPrincipal === activePrincipalId) return;
  principalEpoch += 1;
  activePrincipalId = nextPrincipal;
  hydrateFromStorage(activePrincipalId);
}

export function getOperationPrincipal() {
  return activePrincipalId;
}

export function getOperationPrincipalEpoch() {
  return principalEpoch;
}

/**
 * Detach in-memory private state on logout WITHOUT deleting persisted unresolved
 * financial recovery evidence for the logged-out principal.
 */
export function detachPrincipalOperations() {
  principalEpoch += 1;
  attempts.clear();
  activePrincipalId = "anonymous";
  hydrateFromStorage(activePrincipalId);
}

/**
 * Start or resume a logical operation.
 * Backward-compatible with beginOperation(scope, suppliedKey) and also accepts
 * beginOperation(scope, { intentId, key, resourceRef }).
 */
export function beginOperation(scope, suppliedKeyOrOptions) {
  if (!scope) throw new TypeError("Operation scope is required");
  const isOptions =
    suppliedKeyOrOptions && typeof suppliedKeyOrOptions === "object";
  const intentId = isOptions ? suppliedKeyOrOptions.intentId : null;
  const suppliedKey = isOptions ? suppliedKeyOrOptions.key : suppliedKeyOrOptions;
  const resourceRef = isOptions ? (suppliedKeyOrOptions.resourceRef ?? null) : null;
  const logicalId = resolveLogicalId(scope, intentId);

  if (!attempts.has(logicalId)) {
    const now = Date.now();
    attempts.set(logicalId, {
      logicalId,
      scope: String(scope),
      key: suppliedKey || randomKey(),
      state: OPERATION_STATES.PREPARED,
      createdAt: now,
      updatedAt: now,
      resourceRef,
      unknownOutcome: false,
    });
    persistToStorage(activePrincipalId, [logicalId]);
  }
  return attempts.get(logicalId).key;
}

export function setOperationState(scopeOrKey, nextState, { expectedEpoch } = {}) {
  if (expectedEpoch !== undefined && expectedEpoch !== principalEpoch) return false;
  if (!scopeOrKey || !nextState) return false;
  let updated = false;
  const changedIds = [];
  const now = Date.now();
  const apply = (entry) => {
    entry.state = nextState;
    entry.updatedAt = now;
    entry.unknownOutcome = nextState === OPERATION_STATES.UNKNOWN_OUTCOME;
    updated = true;
    changedIds.push(entry.logicalId);
  };
  if (attempts.has(scopeOrKey)) {
    apply(attempts.get(scopeOrKey));
  } else {
    for (const entry of attempts.values()) {
      if (entry.key === scopeOrKey) apply(entry);
    }
  }
  if (updated) persistToStorage(activePrincipalId, changedIds);
  return updated;
}

export function getOperationKey(scope, intentId) {
  const logicalId = resolveLogicalId(scope, intentId);
  return attempts.get(logicalId)?.key || null;
}

export function isOperationUnknownOutcome(scope, intentId) {
  const logicalId = resolveLogicalId(scope, intentId);
  const entry = attempts.get(logicalId);
  return Boolean(
    entry && (entry.state === OPERATION_STATES.UNKNOWN_OUTCOME || entry.unknownOutcome)
  );
}

export function markOperationUnknownOutcome(scopeOrKey, { expectedEpoch } = {}) {
  return setOperationState(scopeOrKey, OPERATION_STATES.UNKNOWN_OUTCOME, { expectedEpoch });
}

export function getPendingOperations() {
  return Array.from(attempts.values())
    .filter((entry) => !TERMINAL_STATES.has(entry.state))
    .map((entry) => ({
      logicalId: entry.logicalId,
      scope: entry.scope,
      key: entry.key,
      state: entry.state,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      resourceRef: entry.resourceRef ?? null,
      unknownOutcome: entry.state === OPERATION_STATES.UNKNOWN_OUTCOME,
    }));
}

export function reloadPersistedOperations() {
  hydrateFromStorage(activePrincipalId);
  return getPendingOperations();
}

export function finishOperation(scope, intentId) {
  const logicalId = resolveLogicalId(scope, intentId);
  if (attempts.delete(logicalId)) {
    persistToStorage(activePrincipalId, [logicalId]);
  }
}

export function releaseFailedOperationKey(key, { expectedEpoch } = {}) {
  if (expectedEpoch !== undefined && expectedEpoch !== principalEpoch) return;
  if (!key) return;
  const deletedIds = [];
  for (const [logicalId, entry] of attempts) {
    if (entry.key === key) {
      attempts.delete(logicalId);
      deletedIds.push(logicalId);
    }
  }
  if (deletedIds.length) persistToStorage(activePrincipalId, deletedIds);
}

export function clearAllOperations() {
  attempts.clear();
  const { store } = resolvePersistentStorage();
  if (store) {
    try {
      store.removeItem(storageKeyFor(activePrincipalId));
    } catch {
      // Ignore storage errors
    }
  }
}

export function operationHeaders({ idempotencyKey, requestId } = {}) {
  return {
    ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    ...(requestId ? { "X-Request-Id": requestId } : {}),
  };
}

export function withExpectedVersion(body = {}, expectedVersion) {
  return expectedVersion === undefined || expectedVersion === null
    ? body
    : { ...body, expectedVersion };
}

export async function fetchOperationRecoveryStatus(client, { scope, key }) {
  if (!scope || !key) throw new TypeError("scope and key are required");
  return client.get("/operations/status", { params: { scope, key } });
}


// Never use a UI reset to authorize a second uncertain financial operation.
// A stable resource slot survives component remounts; new successful actions
// on the same resource receive a new key.
const activeIntents = new Set();
export function operationIntent(variables, resourceId) {
  const v = variables && typeof variables === "object" ? variables : {};
  const ids = [resourceId, typeof variables === "string" ? variables : null,
    v.orderId, v.itemId, v.sessionId, v.tableId, v.shiftId, v.purchaseItemId,
    v.entryId, v.employeeId, v.deviceId, v.productId, v.typeId, v.sizeId,
    v.addonId, v.id].filter((id) => typeof id === "string" || typeof id === "number");
  return ids.length ? ids.map((id) => encodeURIComponent(String(id))).join("/") : "new";
}
function operationError(code, message, unknownOutcome = false) {
  return { normalizedApiError: true, code, message, unknownOutcome, retryable: false, status: 409, fieldErrors: [] };
}
export async function runTrackedOperation(scope, intentId, execute) {
  const epoch = principalEpoch;
  const principal = activePrincipalId;
  const slot = JSON.stringify([principal, scope, intentId]);
  if (activeIntents.has(slot)) throw operationError("OPERATION_IN_PROGRESS", "العملية قيد التنفيذ");
  activeIntents.add(slot);
  const perform = async () => {
    if (epoch !== principalEpoch) throw operationError("SESSION_CHANGED", "تغيرت الجلسة");
    // Read durable evidence from other tabs before creating a new intent.
    if (getOperationStorageMode() === "localStorage") hydrateFromStorage(principal);
    const prior = attempts.get(resolveLogicalId(scope, intentId));
    if (prior && [OPERATION_STATES.SUBMITTING, OPERATION_STATES.PROCESSING, OPERATION_STATES.UNKNOWN_OUTCOME].includes(prior.state)) {
      throw operationError("UNKNOWN_OPERATION_OUTCOME", "راجع نتيجة العملية السابقة قبل إعادة التنفيذ", true);
    }
    const key = beginOperation(scope, { intentId });
    setOperationState(key, OPERATION_STATES.SUBMITTING, { expectedEpoch: epoch });
    try {
      const result = await execute(key);
      if (epoch !== principalEpoch) throw operationError("SESSION_CHANGED", "تغيرت الجلسة");
      releaseFailedOperationKey(key, { expectedEpoch: epoch });
      return result;
    } catch (error) {
      // G02 returns explicit uncertainty after possibly committed effects.
      const code = error?.code || error?.response?.data?.error?.code;
      const status = error?.status ?? error?.response?.status;
      const uncertain = error?.unknownOutcome || ["UNKNOWN_OPERATION_OUTCOME", "OPERATION_IN_PROGRESS",
        "OPERATION_OWNERSHIP_LOST", "OPERATION_ALREADY_COMPLETED", "IDEMPOTENCY_KEY_REUSED",
        "REQUEST_TIMEOUT", "NETWORK_ERROR", "SESSION_CHANGED", "DUPLICATE_VALUE"].includes(code)
        || !status || status >= 500 || ![400, 401, 403, 404, 409, 422].includes(status);
      if (uncertain) markOperationUnknownOutcome(key, { expectedEpoch: epoch });
      else releaseFailedOperationKey(key, { expectedEpoch: epoch });
      throw error;
    }
  };
  try {
    const locks = globalThis.navigator?.locks;
    if (typeof locks?.request === "function") {
      return await locks.request("caffee_404_intent:" + slot, { ifAvailable: true }, (lock) => {
        if (!lock) throw operationError("OPERATION_IN_PROGRESS", "العملية قيد التنفيذ في نافذة أخرى");
        return perform();
      });
    }
    return await perform();
  } finally { activeIntents.delete(slot); }
}
