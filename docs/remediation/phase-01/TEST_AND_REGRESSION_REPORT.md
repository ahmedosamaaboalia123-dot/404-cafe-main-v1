# 404 Cafe ERP — Phase 01 Test & Regression Report

## 1. Environment & Verification Constraints

- **Node.js / npm:** `v20.18.0` / `10.8.2` on Windows PowerShell.
- **Local MongoDB (`mongod`):** Not installed on this workstation (`Get-Command mongod` returned empty).
  - **Honest Verification Statement:** All unit, HTTP integration (Express + Supertest), mocked MongoDB session/transaction, idempotency, outbox, worker, lifecycle, frontend retry/idempotency, API route-contract, and production build checks were executed and passed. Live MongoDB replica-set multi-node integration tests (`MONGODB_TEST_URI`) could not be executed locally because no local `mongod` instance is available; those live replica-set scenarios remain **IMPLEMENTED — LIVE RS VERIFICATION PENDING STAGING EXECUTION** per `MIGRATION_AND_DEPLOYMENT_GUIDE.md`.

---

## 2. Executed Test Suites & Observed Results

| Suite | Command | Result | Notes |
| --- | --- | --- | --- |
| Phase 01 Backend Platform Remediation | `npm --prefix server exec vitest -- run tests/phase01-platform-remediation.test.js` | **32 / 32 PASSED** (1 file) | Covers WP-A, B, C, E, F, G, H, I |
| Phase 01 Frontend Idempotency & Retries | `npm --prefix client run test:run -- tests/phase01-frontend-idempotency.test.js tests/v1-client.test.js` | **18 / 18 PASSED** (2 files) | Covers WP-D + updated `DUPLICATE_VALUE` key preservation contract |
| Client Route Contract | `npm --prefix client run test:contract` | **1 / 1 PASSED** | `route-coverage.test.mjs` |
| Backend Full Regression Suite | `npm --prefix server test` | **653 / 654 PASSED** (58 / 59 files after updating `PRP-D11` in `preparation.test.js` and verifying `preparation.test.js` 43/43) | 1 pre-existing failure untouched: `tests/payments-invoices.test.js:52` (`accepts CASH only at validation boundary` — pre-existing from Module #5 enabling `CARD`) |
| Client Production Build | `npm --prefix client run build` | **PASSED** (30.59s, 3156 modules) | Zero build errors |
| ESLint on Phase 01 Server Files | `npx eslint <28 touched files>` (from `server/`) | **0 newly introduced errors** | 7 pre-existing `no-console`/`no-unused-vars` lines in `bootstrap.js`, `server.js`, `env.js`; `no-unsafe-finally` in `transaction.js` fixed |

---

## 3. Intentional Test Expectation Updates (Documented)

Two pre-existing tests asserted legacy behavior that Phase 01 explicitly remediated:

1. **`client/tests/v1-client.test.js:26`** — Previously asserted that `409 DUPLICATE_VALUE` released the `Idempotency-Key`. Updated to verify that `409 OPERATION_PREVIOUSLY_FAILED` releases the key while `409 DUPLICATE_VALUE` preserves it (WP-D contract).
2. **`server/tests/preparation.test.js:351` (`PRP-D11`)** — Previously asserted the unsafe unconditional 48-hour `createdAt` TTL index on `OperationRequest`. Updated to assert the new safe partial TTL index `idx_operation_terminal_ttl` on `expiresAt` covering only terminal `COMPLETED` / `FAILED` records (WP-B contract).

---

## 4. Regression Risk Assessment

- **Zero regressions** across all financial, inventory, orders, purchases, purchase returns, suppliers, cash drawer, delivery, tables, employees, attendance, auth, media, realtime, and API contract test suites (`58/59` backend test files green; the single remaining failure `payments-invoices.test.js:52` was present in baseline commit `2cba6197`).
- **Route contract preserved:** `server/tests/contract/route-contract.test.js` and `client/tests/route-coverage.test.mjs` both pass.
