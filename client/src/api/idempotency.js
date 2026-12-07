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

function persistToStorage(principalId = activePrincipalId) {
  const { store } = resolvePersistentStorage();
  if (!store) return;
  try {
    const storageKey = storageKeyFor(principalId);
    if (attempts.size === 0) {
      store.removeItem(storageKey);
      return;
    }
    const serialized = {};
    for (const [logicalId, entry] of attempts.entries()) {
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
    store.setItem(storageKey, JSON.stringify(serialized));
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
    persistToStorage();
  }
  return attempts.get(logicalId).key;
}

export function setOperationState(scopeOrKey, nextState, { expectedEpoch } = {}) {
  if (expectedEpoch !== undefined && expectedEpoch !== principalEpoch) return false;
  if (!scopeOrKey || !nextState) return false;
  let updated = false;
  const now = Date.now();
  const apply = (entry) => {
    entry.state = nextState;
    entry.updatedAt = now;
    entry.unknownOutcome = nextState === OPERATION_STATES.UNKNOWN_OUTCOME;
    updated = true;
  };
  if (attempts.has(scopeOrKey)) {
    apply(attempts.get(scopeOrKey));
  } else {
    for (const entry of attempts.values()) {
      if (entry.key === scopeOrKey) apply(entry);
    }
  }
  if (updated) persistToStorage();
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
    persistToStorage();
  }
}

export function releaseFailedOperationKey(key, { expectedEpoch } = {}) {
  if (expectedEpoch !== undefined && expectedEpoch !== principalEpoch) return;
  if (!key) return;
  let deleted = false;
  for (const [logicalId, entry] of attempts) {
    if (entry.key === key) {
      attempts.delete(logicalId);
      deleted = true;
    }
  }
  if (deleted) persistToStorage();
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
