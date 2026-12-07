# 404 Cafe ERP — Phase 01.1 Finalization Report

## 1. Overall Phase 01 Status

**`IMPLEMENTED — VERIFICATION BLOCKED`**

- **Implementation:** All 15 Phase 01.1 corrective defects (`P01-F01` through `P01-F15`) AND the outdated payment contract test (`payments-invoices.test.js`) are fully implemented and verified by automated unit, HTTP, contract, and build suites (**674/674** executed backend tests passed across **60/60** non-skipped test files; **23/23** targeted frontend + contract tests passed; production frontend build succeeded).
- **Verification Blocker (Gate J):** Live MongoDB Replica Set verification (`MONGODB_TEST_URI`) could not be executed locally because neither `mongod`, `docker`, nor `mongodb-memory-server` is installed on this workstation, and production credentials/databases are strictly off-limits. A complete, runnable live Replica Set suite is ready at `server/tests/integration/phase01-live-replica-set.test.js`.

---

## 2. Commit & Working Tree Reference

- **Original Phase 01 Baseline:** `2cba6197a5e450dcbd0084f8a6ab8adc8c3d4604`
- **Reviewed Phase 01 Commit:** `f640f352b7c3f10bd9dd7a6a1d9a8c1f2c75b22b`
- **Current State:** Phase 01.1 corrective changes in working tree on branch `main` (not deployed, not pushed automatically per §3 & §29).

---

## 3. Summary of Resolved Defects (`P01-F01` through `P01-F15` + Payment Contract)

See [`PHASE_01_FINALIZATION_ISSUE_MATRIX.md`](./PHASE_01_FINALIZATION_ISSUE_MATRIX.md) for full file/test traceability:

- **P01-F01:** Active transaction validation (`inTransaction() === true`) enforced in `transaction.js`; inactive sessions rejected with `503 TRANSACTION_SESSION_INACTIVE`.
- **P01-F02:** Removed `readyState`/DI fallback in `idempotent-handler.js`; added explicit `EXECUTION_CLASS` (`TRANSACTIONAL_MUTATION` default) + in-transaction write fence `assertOperationOwnershipInTransaction()`.
- **P01-F03 & P01-F15:** Schema-aligned `inspectStaleOperations()` (`actorId`, `scope`, `key`), domain reconciliation adapters (`payments.*`, `orders.*`, `drawer.*`, `purchases.*`, `media.*`), `RECOVERY_CLASS`, authorized `repairOperationFromEvidence()`, and authenticated `GET /api/v1/operations/status`.
- **P01-F04, P01-F05, P01-F06:** Durable principal-scoped `localStorage` operation metadata (survives browser restart, never discards unresolved operations after 24h), `intentId` separation from `scope`, `detachPrincipalOperations()` on logout, and `principalEpoch` late-response guard.
- **P01-F07:** Permanent financial duplicate protection (`permanentDeduplication: true, expiresAt: null`) decoupled from response replay compaction (`replayExpiresAt`, `compactExpiredReplayPayloads()`), enforced via Migration `005`.
- **P01-F08, P01-F09, P01-F10:** Fail-closed duplicate-key retry with exact index matching, unified driver+app callback invocation budget (`TRANSACTION_RETRY_BUDGET_EXCEEDED`), and pre-session / pre-callback / pre-commit / pre-backoff deadline checkpoints.
- **P01-F11:** Unique `acquisitionId` per job lease, periodic `renewJobLease()`, lost-lease `AbortSignal` + timer cleanup, and monotonic `fencingToken` preserved via `updateOne` release (no `deleteOne`, no unsafe TTL).
- **P01-F12:** Mandatory `requireOwnershipFilter()` (`409 OPERATION_OWNERSHIP_REQUIRED`) and zero-match `409 OPERATION_OWNERSHIP_LOST` across all operation mutation helpers; administrative repair isolated behind `ADMIN_RECONCILIATION`.
- **P01-F13:** `verifyDatabaseReadiness()` verifying pending migrations + critical index specs before production `READY`, plus `lifecycle.transitionToReady()` guard preventing startup from overriding `DRAINING`/`STOPPED`.
- **P01-F14:** Unified `shutdownDeadlineAt`, idempotent `runtime._shutdownPromise`, explicit `clean` vs `forced` shutdown result with `remainingTransactions`/`remainingWorkers`, and drain-waiter cleanup.
- **Payment Contract (`payments-invoices.test.js`):** Verified `collectCard` was legitimately implemented in commit `2cba6197`; replaced outdated `CASH only` assertion with `PC01–PC05` contract tests verifying `CASH` (DIRECT/COD), `CARD` (DIRECT only, COD rejected), unsupported methods rejected, invalid amounts rejected, and zero drawer movement on `CARD`.

---

## 4. Executed Verification Results

| Verification Command | Result |
| --- | --- |
| `npm --prefix server test` | **60 passed, 1 skipped (61 files) — 674 passed, 3 skipped (677 tests)** (0 failures; skipped file is `tests/integration/phase01-live-replica-set.test.js` gated on `MONGODB_TEST_URI`) |
| `npm --prefix client run test:run -- tests/phase01-1-durable-idempotency.test.js tests/phase01-frontend-idempotency.test.js tests/v1-client.test.js tests/route-coverage.test.mjs` | **4 passed (4 files) — 23 passed (23 tests)** |
| `npm --prefix client run build` | **Passed** (3156 modules, 32.78s) |

---

## 5. Required Migrations & Staging Rollout Prerequisites

1. **Migrations (in order):**
   - `server/src/migrations/004-phase01-idempotency-outbox-indexes.mjs` (Phase 01)
   - `server/src/migrations/005-phase01-1-permanent-dedupe-and-job-leases.mjs` (Phase 01.1 — additive, preserves Migration 004 history)
2. **Staging Gate J Execution (Required before marking `VERIFIED COMPLETE`):**
   - Run `npm --prefix server run test:integration` with `MONGODB_TEST_URI` pointing to an isolated test Replica Set.
   - Run `npm --prefix server run migrate`, `npm --prefix server run indexes:check`, and `npm --prefix server run integrity:check` against staging.
