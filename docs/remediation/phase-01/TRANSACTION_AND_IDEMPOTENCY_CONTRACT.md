# 404 Cafe ERP — Phase 01 Transaction & Idempotency Contract

## 1. Transaction Integrity Contract (`server/src/platform/database/`)

### 1.1 Production Topology Enforcement (`mongoose.js` & `transaction.js`)

- On MongoDB connection, `probeMongoTransactionSupport()` runs `hello` / `ismaster` and verifies:
  - Replica set (`setName` present) OR sharded router (`msg === 'isdbgrid'`)
  - `logicalSessionTimeoutMinutes > 0`
- In `NODE_ENV=production`:
  - `getMongoHealth({ requireTransactions: true })` reports `DOWN` if transactions are unsupported.
  - `runInTransaction()` **strictly forbids** standalone fallback even if `allowStandaloneFallback: true` is passed by a caller, throwing `503 TRANSACTIONS_UNAVAILABLE`.
- In `development` / `test`:
  - Standalone fallback is **disabled by default** and requires explicit opt-in (`options.allowStandaloneFallback === true` or `ALLOW_STANDALONE_TRANSACTION_FALLBACK=true`).

### 1.2 Session Ownership & Nesting

- If a caller passes an active session (`context.session`) or executes inside an `AsyncLocalStorage` request context carrying an active session, `runInTransaction()` reuses that caller-owned session without starting or ending a nested session.
- If a caller passes an ended session (`session.hasEnded === true`), `runInTransaction()` immediately throws `TRANSACTION_SESSION_INVALID`.
- `nextSequence()` propagates `context.session` into `Sequence.findOneAndUpdate`.

### 1.3 Retry & Unknown Commit Semantics

- `TransientTransactionError` is retried up to `maxAttempts` (capped at 5) with exponential backoff + jitter, respecting `deadlineAt` and `AbortSignal`.
- `UnknownTransactionCommitResult` is **NEVER blindly retried**. Unless the caller supplies `options.resolveUnknownCommit(error, context)` and it resolves an authoritative result, `runInTransaction()` throws `503 UNKNOWN_OPERATION_OUTCOME` (`retryable: false`, `details: { unknownOutcome: true }`).
- Active transactions are tracked via `getActiveTransactionCount()` and awaited by `waitForActiveTransactions(timeoutMs)` during graceful shutdown before `disconnectMongo()`.

---

## 2. Idempotency & Operation Ownership Contract (`server/src/platform/idempotency/`)

### 2.1 Operation Lifecycle States

`OperationRequest.status` supports:

| Status | Meaning | TTL Eligible? |
| --- | --- | --- |
| `PROCESSING` | Active in-flight attempt owned by `(leaseOwner, fencingToken)` | **NEVER** |
| `UNKNOWN_OUTCOME` | Lease expired or commit/timeout outcome uncertain; requires inspection | **NEVER** |
| `COMPLETED` | Business transaction + completion committed atomically; response cached | Yes (`expiresAt = +7d`) |
| `FAILED` | Confirmed rollback; client may safely rotate key on `OPERATION_PREVIOUSLY_FAILED` | Yes (`expiresAt = +24h`) |

### 2.2 Invariants

1. **Immutable `requestHash`:** Once recorded for `(actorId, scope, key)`, `requestHash` is never mutated. Reusing a key with a different canonical payload always throws `409 IDEMPOTENCY_KEY_REUSED`, even if the previous attempt `FAILED`.
2. **Fenced Ownership:** Every state transition (`completeOperation`, `renewOperationLease`, `failOperation`, `markOperationUnknownOutcome`) filters on `{ _id, status: 'PROCESSING', leaseOwner, fencingToken }`. If 0 documents match, `409 OPERATION_OWNERSHIP_LOST` is thrown.
3. **No Blind Expired-Lease Reclaim:** When a `PROCESSING` record's `leaseUntil` has passed, `beginOperation()` conditionally transitions it to `UNKNOWN_OUTCOME` (unless `allowExpiredLeaseReclaim: true`) and `idempotentAsyncHandler` returns `503 UNKNOWN_OPERATION_OUTCOME` (`retryable: false`).
4. **Atomic Business + Idempotency Commit:** `idempotentAsyncHandler()` wraps route execution and `completeOperation()` inside a single shared `runInTransaction()` session propagated via `runWithRequestContext()`. Either both the business writes and `COMPLETED` status commit together, or both roll back together.
5. **Safe Partial TTL:** `OperationRequest` uses `idx_operation_terminal_ttl` on `expiresAt` (`expireAfterSeconds: 0`, `partialFilterExpression: { status: { $in: ['COMPLETED', 'FAILED'] }, expiresAt: { $type: 'date' } }`).
6. **Read-Only Reconciliation:** `inspectStaleOperations()` inspects `UNKNOWN_OUTCOME` and expired `PROCESSING` records without mutating business data.

---

## 3. HTTP Deadline & Frontend Retry Contract

### 3.1 HTTP Deadlines (`response-timeout.js`, `error-handler.js`, `env.js`)

- Default `HTTP_REQUEST_TIMEOUT_MS` raised from `1000ms` to `15000ms` (`min: 500, max: 60000`).
- Read requests (`GET`, `HEAD`, `OPTIONS`) exceeding the deadline return `503 REQUEST_TIMEOUT` (`retryable: true`) and abort their request `AbortSignal` on timeout or client disconnect.
- Mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) exceeding the deadline return `503 UNKNOWN_OPERATION_OUTCOME` (`retryable: false`, `details: { unknownOutcome: true }`) and keep the server-side transaction alive to finish atomically rather than leaving partial state.
- `errorHandler` and `response.js` enforce single-response ownership (`res.headersSent || res.writableEnded`) and preserve explicit `ApiError` Arabic messages for `503` responses.

### 3.2 Frontend Classification & Key Lifecycle (`client/src/api/`)

- Requests are classified into `READ_ONLY`, `IDEMPOTENT_MUTATION`, `UNPROTECTED_MUTATION`, and `AUTH`.
- Automatic cold-start `503` retries (max 2, bounded backoff + jitter, respecting `Retry-After`) are permitted **only** for `READ_ONLY` and `IDEMPOTENT_MUTATION` (preserving exact original `Idempotency-Key`, body, and `expectedVersion`). `UNPROTECTED_MUTATION` and `AUTH` are **never** auto-retried.
- Operation keys are persisted in `sessionStorage` scoped to the authenticated principal (`setOperationPrincipal`) so keys survive page reloads and are isolated across accounts and cleared on logout (`clearSession()`).
- Keys are released **only** on `409 OPERATION_PREVIOUSLY_FAILED` (confirmed rollback) or explicit `finishOperation()`. Keys are **retained** on `409 DUPLICATE_VALUE`, `409 OPERATION_IN_PROGRESS`, `503 UNKNOWN_OPERATION_OUTCOME`, timeouts, and network/5xx errors.
- TanStack Query (`queryClient.js`) never retries `UNKNOWN_OPERATION_OUTCOME`, `OPERATION_IN_PROGRESS`, or requests already retried by Axios, and keeps `mutations: { retry: false }`.
