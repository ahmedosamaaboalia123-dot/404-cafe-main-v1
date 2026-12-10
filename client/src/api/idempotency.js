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
export async function runTrackedOperation(scope, intentId, execute, options = {}) {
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
    const legacy = [...attempts.values()].find((entry) => entry.scope !== scope &&
      canonicalRecoveryScope(entry.scope) === scope && entry.key !== options.key && !TERMINAL_STATES.has(entry.state));
    if (legacy) throw operationError("UNKNOWN_OPERATION_OUTCOME", "توجد عملية سابقة معلقة من النسخة القديمة؛ تحقق منها أولاً", true);
    if (prior && [OPERATION_STATES.SUBMITTING, OPERATION_STATES.PROCESSING, OPERATION_STATES.UNKNOWN_OUTCOME].includes(prior.state)) {
      throw operationError("UNKNOWN_OPERATION_OUTCOME", "راجع نتيجة العملية السابقة قبل إعادة التنفيذ", true);
    }
    const key = beginOperation(scope, { intentId, key: options.key, resourceRef: options.resourceRef });
    setOperationState(key, OPERATION_STATES.SUBMITTING, { expectedEpoch: epoch });
    // Never dispatch when the recovery identity could not be durably recorded.
    try {
      const store = globalThis.localStorage;
      const saved = JSON.parse(store.getItem(storageKeyFor(principal)) || "{}")[resolveLogicalId(scope, intentId)];
      if (saved?.key !== key || saved.state !== OPERATION_STATES.SUBMITTING) throw new Error("not persisted");
    } catch {
      throw operationError("OPERATION_STORAGE_UNAVAILABLE", "تعذر حفظ مفتاح العملية بأمان؛ لم يتم إرسال الطلب");
    }
    try {
      const result = await execute(key);
      if (epoch !== principalEpoch) throw operationError("SESSION_CHANGED", "تغيرت الجلسة");
      releaseFailedOperationKey(key, { expectedEpoch: epoch });
      return result;
    } catch (error) {
      // G02 returns explicit uncertainty after possibly committed effects.
      const code = error?.response?.data?.error?.code || error?.code;
      const status = error?.status ?? error?.response?.status;
      // Only explicit pre-execution rejection or server-confirmed rollback releases an intent.
      const definite = ["OPERATION_PREVIOUSLY_FAILED", "VALIDATION_ERROR", "INVALID_REQUEST", "OPERATION_SLOT_OCCUPIED", "INVALID_IDEMPOTENCY_KEY"].includes(code) || error?.confirmedRollback === true;
      const uncertain = error?.unknownOutcome || !definite || !status || status >= 500;
      if (uncertain) markOperationUnknownOutcome(key, { expectedEpoch: epoch });
      else releaseFailedOperationKey(key, { expectedEpoch: epoch });
      throw error;
    }
  };
  try {
    const locks = globalThis.navigator?.locks;
    if (typeof locks?.request === "function") {
      return await locks.request("caffee_404_intent_principal:" + principal, { ifAvailable: true }, (lock) => {
        if (!lock) throw operationError("OPERATION_IN_PROGRESS", "العملية قيد التنفيذ في نافذة أخرى");
        return perform();
      });
    }
    return await perform();
  } finally { activeIntents.delete(slot); }
}


const legacyScopes = Object.freeze({
  "cancellation:approve":"order-cases.approve", "cancellation:reject":"order-cases.reject",
  "order:create":"orders.create", "order:add-items":"orders.append", "order:cancel-item":"orders.cancel-item",
  "order:cancel":"orders.cancel", "order:ready":"orders.item-ready", "order:ready-all":"orders.ready-all",
  "order:complete-takeaway":"orders.complete-takeaway", "payment:collect":"payments.collect",
  "table:open":"tables.open-order", "table:add-items":"tables.add-items", "table:cancel":"tables.cancel-session",
  "table:close":"tables.close-session", "table:reserve":"tables.reserve",
  "table:release-reservation":"tables.release-reservation", "table:transfer":"tables.transfer", "table:void-item":"tables.void-item",
  "drawer:open":"drawer.open", "drawer:in":"drawer.cash-in", "drawer:out":"drawer.cash-out", "drawer:close":"drawer.close",
  "purchase:create":"purchases.create", "purchase:update":"purchases.update", "purchase:delete":"purchases.delete",
  "purchase:split":"purchases.split", "purchase:register-item":"purchases.register-item", "purchase:register-many":"purchases.register-many",
  "return:create":"purchase-returns.create", "return:void":"purchase-returns.void",
  "material:create":"inventory.material", "material:delete":"inventory.material-delete", "material:withdraw":"inventory.withdraw",
  "supplier:create":"suppliers.create", "supplier:archive":"suppliers.archive", "supplier:unarchive":"suppliers.unarchive",
  "supplier:delete":"suppliers.delete", "supplier:entry":"suppliers.entry", "supplier:update-entry":"suppliers.update-entry",
  "supplier:delete-entry":"suppliers.delete-entry",
  "category:create":"products.category.create",
  "category:update":"products.category.update",
  "product:create":"products.product.create",
  "product:update":"products.product.update",
  "product:bulk-update":"products.bulk.update",
  "product:import-catalog":"products.catalog.import",
  "product:create-type":"products.type.create",
  "product:update-type":"products.type.update",
  "product:delete-type":"products.type.delete",
  "product:create-size":"products.size.create",
  "product:update-size":"products.size.update",
  "product:delete-size":"products.size.delete",
  "product:delete":"products.product.delete",
  "product:create-addon":"products.addon.create",
  "product:create-central-addon":"products.central-addon.create",
  "product:update-addon":"products.addon.update",
  "product:delete-addon":"products.addon.delete",
  "product:toggle-availability":"products.product.toggle-availability",
  "product:emergency-swap":"products.recipe.emergency-swap",
  "product:replace-recipe":"products.recipe.replace"
});
export function canonicalRecoveryScope(scope) {
  const alias = Object.keys(legacyScopes).sort((a,b) => b.length - a.length)
    .find((name) => scope === name || scope.startsWith(name + ":"));
  return alias ? legacyScopes[alias] : scope;
}

// A status query is not permission to resubmit. Only the exact owner's durable
// terminal record, with the matching identity and proven classification, clears a slot.
export async function verifyPendingOperation(client, entry) {
  const epoch = principalEpoch;
  const principal = activePrincipalId;
  const locks = globalThis.navigator?.locks;
  const verify = async () => {
  if (epoch !== principalEpoch) throw operationError("SESSION_CHANGED", "تغيرت الجلسة");
  if (getOperationStorageMode() === "localStorage") hydrateFromStorage(principal);
  if (activePrincipalId === "anonymous" || !getPendingOperations().some((op) => op.key === entry.key && op.scope === entry.scope)) {
    throw operationError("SESSION_CHANGED", "العملية غير متاحة للحساب الحالي");
  }
  const scope = canonicalRecoveryScope(entry.scope);
  const envelope = await fetchOperationRecoveryStatus(client, { scope, key: entry.key });
  if (epoch !== principalEpoch) throw operationError("SESSION_CHANGED", "تغيرت الجلسة");
  const data = envelope?.ok === true ? envelope.data : null;
  if (!data || data.scope !== scope || data.key !== entry.key) {
    throw operationError("INVALID_API_ENVELOPE", "لم يتم تأكيد هوية العملية");
  }
  const terminal = (data.status === "COMPLETED" && data.classification === "CONFIRMED_COMPLETED") ||
    (data.status === "FAILED" && data.classification === "CONFIRMED_ROLLED_BACK");
  // Do not release an active in-memory invocation, even if the server is already terminal.
  const isActive = [...activeIntents].some((slot) => {
    if (!slot.startsWith("[")) return false;
    const [principal, activeScope, intentId] = JSON.parse(slot);
    return principal === activePrincipalId && activeScope === entry.scope &&
      resolveLogicalId(activeScope, intentId) === entry.logicalId;
  });
  if (terminal && !isActive) releaseFailedOperationKey(entry.key, { expectedEpoch: epoch });
  return { classification: data.classification, terminal: terminal && !isActive };
  };
  if (typeof locks?.request === "function") {
    return locks.request("caffee_404_intent_principal:" + principal, { ifAvailable: true }, (lock) => {
      if (!lock) throw operationError("OPERATION_IN_PROGRESS", "عملية أخرى قيد التنفيذ");
      return verify();
    });
  }
  return verify();
}

// Public checkout belongs to the browser, not to a logged-in employee. No
// customer phone, request payload or token is persisted in this operation store.
export async function runPublicTrackedOperation(scope, intentId, execute) {
  const slot = "caffee_404_public_op:" + encodeURIComponent(JSON.stringify([scope, intentId]));
  if (activeIntents.has(slot)) throw operationError("OPERATION_IN_PROGRESS", "العملية قيد التنفيذ");
  activeIntents.add(slot);
  const perform = async () => {
    let store;
    let key;
    try {
      store = globalThis.localStorage;
      if (store.getItem(slot)) throw operationError("UNKNOWN_OPERATION_OUTCOME", "راجع طلبك السابق من سجل الطلبات أو تواصل مع الكافيه قبل إعادة الإرسال", true);
      key = globalThis.crypto?.randomUUID?.();
      if (!key) throw new Error("secure random unavailable");
      store.setItem(slot, JSON.stringify({ key, createdAt: Date.now() }));
      if (JSON.parse(store.getItem(slot) || "{}").key !== key) throw new Error("not persisted");
    } catch (error) {
      if (error?.normalizedApiError) throw error;
      throw operationError("OPERATION_STORAGE_UNAVAILABLE", "تعذر حفظ مفتاح الطلب؛ لم يتم إرساله");
    }
    try {
      const result = await execute(key);
      if (JSON.parse(store.getItem(slot) || "{}").key === key) store.removeItem(slot);
      return result;
    } catch (error) {
      const code = error?.response?.data?.error?.code || error?.code;
      const status = error?.status ?? error?.response?.status;
      const definite = !error?.unknownOutcome && status < 500 &&
        (["OPERATION_PREVIOUSLY_FAILED", "VALIDATION_ERROR", "INVALID_REQUEST", "OPERATION_SLOT_OCCUPIED", "INVALID_IDEMPOTENCY_KEY"].includes(code) || error?.confirmedRollback === true);
      if (definite && JSON.parse(store.getItem(slot) || "{}").key === key) store.removeItem(slot);
      throw error;
    }
  };
  try {
    const locks = globalThis.navigator?.locks;
    if (typeof locks?.request === "function") {
      return await locks.request(slot, { ifAvailable: true }, (lock) => {
        if (!lock) throw operationError("OPERATION_IN_PROGRESS", "العملية قيد التنفيذ في نافذة أخرى");
        return perform();
      });
    }
    // Anonymous checkout has no authenticated server slot. Never silently
    // degrade to a non-atomic localStorage claim across tabs.
    if (scope === "public-orders.create") throw operationError("OPERATION_STORAGE_UNAVAILABLE", "متصفحك لا يدعم الحماية الآمنة للطلب؛ استخدم متصفحًا حديثًا واتصال HTTPS");
    return await perform();
  } finally { activeIntents.delete(slot); }
}


// Status recovery is a read-only operation. A missing or mismatched record is
// never proof of rollback. Completion stays blocked until explicitly acknowledged.
export async function verifyPublicTrackedOperation(scope, intentId, inspect, { acknowledgeCompleted = false, acknowledge } = {}) {
  const slot = "caffee_404_public_op:" + encodeURIComponent(JSON.stringify([scope, intentId]));
  if (activeIntents.has(slot)) throw operationError("OPERATION_IN_PROGRESS", "العملية قيد التنفيذ");
  activeIntents.add(slot);
  const verify = async () => {
    const store = globalThis.localStorage;
    const saved = JSON.parse(store.getItem(slot) || "null");
    if (!saved?.key) return { status: "NO_PENDING", cleared: false };
    const result = await inspect(saved.key);
    if (JSON.parse(store.getItem(slot) || "null")?.key !== saved.key) {
      throw operationError("OPERATION_IN_PROGRESS", "تغيرت العملية المعلقة");
    }
    const rolledBack = result?.status === "FAILED" && result?.classification === "CONFIRMED_ROLLED_BACK";
    const completed = result?.status === "COMPLETED" && result?.classification === "CONFIRMED_COMPLETED";
    const cleared = rolledBack || (completed && acknowledgeCompleted);
    if (cleared) {
      if (acknowledge) {
        const ack = await acknowledge(saved.key);
        if (ack?.scope !== scope || ack?.key !== saved.key || ack?.status !== result.status) throw operationError("INVALID_API_ENVELOPE","تعذر تأكيد الحجز");
      }
      store.removeItem(slot);
    }
    return { status: result?.status ?? "UNKNOWN_OUTCOME", classification: result?.classification, orderNumber: result?.orderNumber ?? null, cleared };
  };
  try {
    const locks = globalThis.navigator?.locks;
    if (typeof locks?.request === "function") {
      return await locks.request(slot, { ifAvailable: true }, (lock) => {
        if (!lock) throw operationError("OPERATION_IN_PROGRESS", "العملية قيد التنفيذ في نافذة أخرى");
        return verify();
      });
    }
    return await verify();
  } finally { activeIntents.delete(slot); }
}

export function hasPendingPublicOperation(scope, intentId) {
  try {
    return Boolean(globalThis.localStorage.getItem("caffee_404_public_op:" + encodeURIComponent(JSON.stringify([scope, intentId]))));
  } catch { return false; }
}


// Identical commands against the same explicitly versioned resource receive
// the same key on independent devices. Unversioned commands use a fresh UUID:
// two equal baskets/cash amounts can be intentional distinct business actions.
function canonicalCommand(value) {
  if (Array.isArray(value)) return value.map(canonicalCommand);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined)
      .map((key) => [key, canonicalCommand(value[key])]));
  }
  return value;
}
export async function digestOperationIdentity(value) {
  if (!globalThis.crypto?.subtle) throw operationError("OPERATION_STORAGE_UNAVAILABLE", "البيئة لا تدعم حفظ هوية العملية بشكل آمن");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
export async function versionedOperationKey(scope, resource, body) {
  const versioned = body && typeof body === "object" && Object.entries(body).some(([name, value]) =>
    /^expected(?:[A-Z][A-Za-z]*)?Version$/.test(name) && Number.isSafeInteger(value) && value >= 0);
  if (!versioned || !resource || resource === "new") return null;
  return "g03.v1." + await digestOperationIdentity(JSON.stringify(canonicalCommand([scope, resource, body])));
}

// A caller-supplied key is accepted only when it belongs to a currently
// executing tracked operation; arbitrary ephemeral keys must not bypass tracking.
export async function runAdminCommand(scope, resource, body, suppliedKey, execute) {
  const epoch = principalEpoch;
  const owned = [...attempts.values()].find((entry) => entry.key === suppliedKey &&
    canonicalRecoveryScope(entry.scope) === scope && entry.state === OPERATION_STATES.SUBMITTING &&
    [...activeIntents].some((slot) => {
      if (!slot.startsWith("[")) return false;
      const [principal, activeScope, intentId] = JSON.parse(slot);
      return principal === activePrincipalId && activeScope === entry.scope &&
        resolveLogicalId(activeScope, intentId) === entry.logicalId;
    }));
  if (owned) return execute(suppliedKey);
  const prepared = [...attempts.values()].find(entry => entry.key === suppliedKey && entry.state === OPERATION_STATES.PREPARED && canonicalRecoveryScope(entry.scope) === scope);
  const key = prepared?.key || await versionedOperationKey(scope, resource, body);
  if (epoch !== principalEpoch) throw operationError("SESSION_CHANGED", "تغيرت الجلسة");
  return runTrackedOperation(scope, resource, execute, { key, resourceRef: resource === "new" ? null : resource });
}


export async function runPublicCommand(scope, intentId, suppliedKey, execute) {
  const slot = "caffee_404_public_op:" + encodeURIComponent(JSON.stringify([scope, intentId]));
  const saved = JSON.parse(globalThis.localStorage.getItem(slot) || "null");
  if (saved?.key && saved.key === suppliedKey && activeIntents.has(slot)) return execute(suppliedKey);
  return runPublicTrackedOperation(scope, intentId, execute);
}

export function listPublicPendingOperations(filter = () => true) {
  const prefix = "caffee_404_public_op:";
  const entries = [];
  for (let i = 0; i < globalThis.localStorage.length; i += 1) {
    const slot = globalThis.localStorage.key(i);
    if (!slot?.startsWith(prefix)) continue;
    try {
      const [scope, intentId] = JSON.parse(decodeURIComponent(slot.slice(prefix.length)));
      const saved = JSON.parse(globalThis.localStorage.getItem(slot) || "null");
      if (saved?.key && filter(scope, intentId)) entries.push({ scope, intentId, key: saved.key, createdAt: saved.createdAt, slot });
    } catch { /* corrupted metadata is not evidence of rollback */ }
  }
  return entries;
}
export function releasePublicPendingByKey(scope, key, filter = () => true) {
  for (const entry of listPublicPendingOperations((entryScope, intentId) => entryScope === scope && filter(intentId))) {
    if (entry.key === key && !activeIntents.has(entry.slot) &&
      JSON.parse(globalThis.localStorage.getItem(entry.slot) || "null")?.key === key) globalThis.localStorage.removeItem(entry.slot);
  }
}

export async function listSharedAdminOperations(client) {
  const epoch = principalEpoch;
  const local = reloadPersistedOperations();
  const envelope = await client.get("/operations/pending");
  if (epoch !== principalEpoch || envelope?.ok !== true || !Array.isArray(envelope.data?.entries)) throw operationError("SESSION_CHANGED", "تعذر جلب العمليات المعلقة");
  const combined = new Map(local.map(entry => [canonicalRecoveryScope(entry.scope) + ":" + entry.key, entry]));
  for (const entry of envelope.data.entries) {
    const id = entry.scope + ":" + entry.key;
    if (!combined.has(id)) combined.set(id, entry);
  }
  return [...combined.values()];
}
export async function verifySharedAdminOperation(client, entry, acknowledge = false) {
  const epoch = principalEpoch;
  const principal = activePrincipalId;
  const verify = async () => {
    if (principal === "anonymous" || epoch !== principalEpoch || activeIntents.size) throw operationError("OPERATION_IN_PROGRESS", "تعذر التحقق أثناء تنفيذ عملية أخرى");
    const scope = canonicalRecoveryScope(entry.scope);
    const envelope = await fetchOperationRecoveryStatus(client, { scope, key: entry.key });
    const data = envelope?.ok === true && envelope.data;
    if (epoch !== principalEpoch || data?.scope !== scope || data?.key !== entry.key) throw operationError("INVALID_API_ENVELOPE", "لم يتم تأكيد هوية العملية");
    const terminal = (data.status === "COMPLETED" && data.classification === "CONFIRMED_COMPLETED") || (data.status === "FAILED" && data.classification === "CONFIRMED_ROLLED_BACK");
    if (terminal && acknowledge) {
      const ack = await client.post("/operations/acknowledge", {scope, key: entry.key});
      if (epoch !== principalEpoch || ack?.ok !== true || ack.data?.scope !== scope || ack.data?.key !== entry.key || ack.data?.status !== data.status) throw operationError("INVALID_API_ENVELOPE", "تعذر تأكيد النتيجة");
      reloadPersistedOperations();
      releaseFailedOperationKey(entry.key, {expectedEpoch: epoch});
    }
    return {...data, terminal, cleared: terminal && acknowledge};
  };
  const locks = globalThis.navigator?.locks;
  return typeof locks?.request === "function" ? locks.request("caffee_404_intent_principal:" + principal, {ifAvailable:true}, lock => {
    if (!lock) throw operationError("OPERATION_IN_PROGRESS", "عملية قيد التنفيذ");
    return verify();
  }) : verify();
}

export async function verifySharedPublicOperation(entry, inspect, acknowledge, filter, confirmed = false) {
  const locals = listPublicPendingOperations((scope,intentId)=>scope===entry.scope && filter(intentId)).filter(x=>x.key===entry.key);
  if (locals.some(x=>activeIntents.has(x.slot))) throw operationError("OPERATION_IN_PROGRESS","عملية قيد التنفيذ");
  const result = await inspect(entry);
  const terminal = (result?.status === "COMPLETED" && result.classification === "CONFIRMED_COMPLETED") ||
    (result?.status === "FAILED" && result.classification === "CONFIRMED_ROLLED_BACK");
  if (terminal && confirmed) {
    const ack = await acknowledge(entry);
    if (ack?.scope !== entry.scope || ack?.key !== entry.key || ack?.status !== result.status) throw operationError("INVALID_API_ENVELOPE","تعذر تأكيد الحجز");
    releasePublicPendingByKey(entry.scope,entry.key,filter);
  }
  return {...result,terminal,cleared:terminal && confirmed};
}

export function checkoutRecoveryCode() {
  return listPublicPendingOperations((scope,intent)=>scope==="public-orders.create" && intent==="checkout")[0]?.key || "";
}
export async function importCheckoutRecoveryCode(code) {
  const key=String(code || "").trim();
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) throw operationError("INVALID_REQUEST","رمز الاستعادة غير صالح");
  const slot="caffee_404_public_op:"+encodeURIComponent(JSON.stringify(["public-orders.create","checkout"]));
  if(activeIntents.has(slot)) throw operationError("OPERATION_IN_PROGRESS","طلب قيد التنفيذ");
  const locks=globalThis.navigator?.locks;
  if(typeof locks?.request!=="function") throw operationError("OPERATION_STORAGE_UNAVAILABLE","استخدم متصفحًا يدعم الحماية الآمنة للطلب");
  return locks.request(slot,{ifAvailable:true},lock=>{
    if(!lock) throw operationError("OPERATION_IN_PROGRESS","طلب قيد التنفيذ");
    const old=checkoutRecoveryCode();
    if(old && old!==key) throw operationError("UNKNOWN_OPERATION_OUTCOME","تحقق من الطلب المعلق الحالي أولاً",true);
    globalThis.localStorage.setItem(slot,JSON.stringify({key,createdAt:Date.now()}));
    if(checkoutRecoveryCode()!==key) throw operationError("OPERATION_STORAGE_UNAVAILABLE","تعذر حفظ الرمز");
  });
}
