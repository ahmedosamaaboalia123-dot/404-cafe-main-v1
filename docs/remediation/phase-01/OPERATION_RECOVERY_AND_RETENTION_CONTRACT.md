# 404 Cafe ERP — Operation Recovery & Retention Contract (Phase 01.1)

## 1. Operation Identity & Principal Isolation

- **Backend Authoritative Key:** Unique compound index `{ actorId: 1, scope: 1, key: 1 }` on `OperationRequest`.
- **Immutable Request Hash:** `requestHash` (SHA-256 of canonicalized request payload) is bound on creation and never mutated. Mismatched reuse always throws `409 IDEMPOTENCY_KEY_REUSED`.
- **Principal Isolation:**
  - Backend recovery endpoint `GET /api/v1/operations/status?scope=...&key=...` derives `actorId` exclusively from `req.auth.actorId` (never from client query/body) and returns `404 OPERATION_NOT_FOUND` for any record not belonging to the authenticated actor.
  - Frontend stores minimal recovery metadata in `localStorage` namespaced by `caffee_404_ops_v2:<principalId>` and guards late responses with `principalEpoch`. Logout calls `detachPrincipalOperations()` to clear in-memory private state while preserving the logged-out principal's unresolved financial evidence for future recovery on re-login.

---

## 2. Execution Classifications (`idempotent-handler.js`)

| Classification | Default? | Behavior |
| --- | --- | --- |
| `TRANSACTIONAL_MUTATION` | **Yes (Default)** | Mandatory `runInTransaction({ protectedMutation: true })` wrapping `assertOperationOwnershipInTransaction()` write fence + business handler + `completeOperation()`. Never falls back based on `readyState` or injected mocks. |
| `EXTERNAL_EFFECT_STAGED` | Opt-in only | For routes with external provider calls (e.g., Cloudinary media upload) that use durable staging + deferred cleanup. |
| `EXPLICIT_NON_TRANSACTIONAL` | Opt-in only | Only for explicitly documented safe non-transactional operations. |

---

## 3. Authoritative Recovery Classifications (`operation-reconciliation.js`)

| Classification | Meaning | Safe Action |
| --- | --- | --- |
| `CONFIRMED_COMPLETED` | Durable `COMPLETED` record or domain adapter verified all required business records (e.g., `OrderPayment` + `CashDrawerTransaction`). | Replay or return reconstructed authoritative response; never re-execute. |
| `CONFIRMED_ROLLED_BACK` | Durable `FAILED` record confirming transaction rollback. | Client may rotate key and submit a new attempt. |
| `ACTIVE_PROCESSING` | `PROCESSING` record with active unexpired lease. | Wait / poll status; do not duplicate. |
| `EXTERNAL_EFFECT_PENDING` | Staged external effect (e.g., `MediaAsset` in `UPLOADING`) awaiting provider confirmation/cleanup. | Inspect staging/cleanup state; do not blindly retry. |
| `INCONSISTENT_RECORDS` | Partial/mismatched business records detected (e.g., `CASH DIRECT` payment without linked `CashDrawerTransaction`). | Escalate for manual accounting audit. |
| `INSUFFICIENT_EVIDENCE` | No authoritative business record found for an unresolved operation. | Do **NOT** infer rollback; hold for manual verification. |
| `MANUAL_REVIEW_REQUIRED` | Legacy/unregistered scope lacking an authoritative adapter. | Escalate for manual review. |

---

## 4. Permanent Duplicate Protection vs. Response Replay Retention

1. **Permanent Deduplication (`permanentDeduplication: true`, `expiresAt: null`):**
   - All protected financial `COMPLETED` records remain permanently in `operationrequests` (excluded from `idx_operation_terminal_ttl`, which filters strictly on `{ status: { $in: ['COMPLETED', 'FAILED'] }, permanentDeduplication: false, expiresAt: { $type: 'date' } }`).
   - Retrying a completed financial operation after 7+ days can NEVER re-execute the mutation.
2. **Response Replay Compaction (`replayExpiresAt`, `responsePayloadCompacted`):**
   - Large cached HTTP response payloads may be compacted via `compactExpiredReplayPayloads()` after `replayExpiresAt` (default 7 days), setting `responsePayload: null, responsePayloadCompacted: true` while preserving `(actorId, scope, key, requestHash, status: 'COMPLETED', resourceRefs)`.
   - Subsequent retries of a compacted completed operation return `409 OPERATION_ALREADY_COMPLETED` with `resourceRefs` (or authoritative recovery via `GET /api/v1/operations/status`).
3. **Unresolved Operations (`PROCESSING`, `UNKNOWN_OUTCOME`):**
   - Backend: `expiresAt: null` — NEVER eligible for MongoDB TTL.
   - Frontend: Persisted in `localStorage` with NO age-based eviction; retained until authoritative confirmation (`CONFIRMED_COMPLETED` / `CONFIRMED_FAILED`) or explicit user/admin resolution.
