const STORAGE_PREFIX = "caffee_404_idempotency_v1:";
const MAX_PERSISTED_AGE_MS = 24 * 60 * 60 * 1000;

let activePrincipalId = "anonymous";
const attempts = new Map();

const randomKey = () =>
  globalThis.crypto?.randomUUID?.() ||
  `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function getSessionStorage() {
  try {
    return globalThis.sessionStorage || null;
  } catch {
    return null;
  }
}

function storageKeyFor(principalId) {
  return `${STORAGE_PREFIX}${principalId || "anonymous"}`;
}

function hydrateFromStorage(principalId = activePrincipalId) {
  attempts.clear();
  const store = getSessionStorage();
  if (!store) return;
  try {
    const raw = store.getItem(storageKeyFor(principalId));
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    const now = Date.now();
    for (const [scope, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry.key !== "string" || !entry.key) continue;
      if (entry.createdAt && now - entry.createdAt > MAX_PERSISTED_AGE_MS) continue;
      attempts.set(scope, {
        key: entry.key,
        createdAt: entry.createdAt || now,
        unknownOutcome: Boolean(entry.unknownOutcome),
      });
    }
  } catch {
    // Ignore corrupted sessionStorage payloads
  }
}

function persistToStorage(principalId = activePrincipalId) {
  const store = getSessionStorage();
  if (!store) return;
  try {
    const key = storageKeyFor(principalId);
    if (attempts.size === 0) {
      store.removeItem(key);
      return;
    }
    const serialized = {};
    for (const [scope, entry] of attempts.entries()) {
      serialized[scope] = {
        key: entry.key,
        createdAt: entry.createdAt,
        unknownOutcome: Boolean(entry.unknownOutcome),
      };
    }
    store.setItem(key, JSON.stringify(serialized));
  } catch {
    // Ignore storage quota/availability errors
  }
}

// Hydrate initial anonymous/default scope on module load
hydrateFromStorage(activePrincipalId);

export function setOperationPrincipal(principalId) {
  const nextPrincipal = String(principalId || "anonymous");
  if (nextPrincipal === activePrincipalId) return;
  activePrincipalId = nextPrincipal;
  hydrateFromStorage(activePrincipalId);
}

export function getOperationPrincipal() {
  return activePrincipalId;
}

export function beginOperation(scope, suppliedKey) {
  if (!scope) throw new TypeError("Operation scope is required");
  if (!attempts.has(scope)) {
    attempts.set(scope, {
      key: suppliedKey || randomKey(),
      createdAt: Date.now(),
      unknownOutcome: false,
    });
    persistToStorage();
  }
  return attempts.get(scope).key;
}

export function getOperationKey(scope) {
  return attempts.get(scope)?.key || null;
}

export function isOperationUnknownOutcome(scope) {
  return Boolean(attempts.get(scope)?.unknownOutcome);
}

export function markOperationUnknownOutcome(scopeOrKey) {
  if (!scopeOrKey) return;
  let updated = false;
  if (attempts.has(scopeOrKey)) {
    attempts.get(scopeOrKey).unknownOutcome = true;
    updated = true;
  } else {
    for (const entry of attempts.values()) {
      if (entry.key === scopeOrKey) {
        entry.unknownOutcome = true;
        updated = true;
      }
    }
  }
  if (updated) persistToStorage();
}

export function getPendingOperations() {
  return Array.from(attempts.entries()).map(([scope, entry]) => ({
    scope,
    key: entry.key,
    createdAt: entry.createdAt,
    unknownOutcome: Boolean(entry.unknownOutcome),
  }));
}

export function finishOperation(scope) {
  if (attempts.delete(scope)) {
    persistToStorage();
  }
}

export function releaseFailedOperationKey(key) {
  if (!key) return;
  let deleted = false;
  for (const [scope, entry] of attempts) {
    if (entry.key === key) {
      attempts.delete(scope);
      deleted = true;
    }
  }
  if (deleted) persistToStorage();
}

export function clearAllOperations() {
  attempts.clear();
  const store = getSessionStorage();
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
