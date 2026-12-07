# 404 Cafe ERP — Live MongoDB Replica Set Verification Report

## 1. Workstation Environment Inspection

- **Operating System:** Windows PowerShell
- **Node.js / npm:** `v20.18.0` / `10.8.2`
- **Mongoose / MongoDB Driver:** `mongoose@^8.24.4`
- **Local `mongod`:** Not installed (`Get-Command mongod` returned empty)
- **Local `docker`:** Not installed (`Get-Command docker` returned empty)
- **`mongodb-memory-server`:** Not installed in `server/node_modules`
- **`MONGODB_TEST_URI`:** Not configured in local environment

## 2. Live Replica Set Verification Status (Gate J)

**Status:** `VERIFICATION BLOCKED (ENVIRONMENT PREREQUISITE UNAVAILABLE)`

Per §20.1 and §20.5 of the Phase 01.1 specification:
- No system software was installed without authorization.
- No production database or production credentials were used for testing.
- A real, runnable MongoDB Replica Set integration test suite has been created at:
  `server/tests/integration/phase01-live-replica-set.test.js`
  with a safety guard requiring `MONGODB_TEST_URI` to contain `test` in its URI/database name and verifying via `admin().command({ hello: 1 })` that the target is a real Replica Set or `mongos`.

### Scenarios Covered in `phase01-live-replica-set.test.js` (Ready to Execute)
1. Idempotent execution of Migrations `001`–`005` (`runPendingMigrations`) followed by `verifyDatabaseReadiness()`.
2. Real multi-document rollback on mid-transaction failure inside `runInTransaction()`.
3. Atomic commit of business state + `completeOperation()` with `permanentDeduplication: true, expiresAt: null`.
4. Real `JobLease` mutual exclusion and monotonic `fencingToken` (`1 -> 2`) across `releaseJobLease()` and re-acquisition.

## 3. Exact Reproducible Commands for Staging / Replica Set Execution

Once an isolated MongoDB Replica Set (e.g., local Docker `mongo:7` with `--replSet rs0` or a dedicated staging test cluster) is available:

```powershell
# 1. Point to an isolated TEST replica set database (must contain "test" in URI)
$env:MONGODB_TEST_URI = "mongodb://127.0.0.1:27017/cafe404_phase01_test?replicaSet=rs0"

# 2. Execute live MongoDB Replica Set integration suite
npm --prefix server run test:integration

# 3. Verify migrations & index compliance against the test replica set
$env:MONGODB_URI = $env:MONGODB_TEST_URI
npm --prefix server run migrate
npm --prefix server run indexes:check
npm --prefix server run integrity:check
```

## 4. Guarantees Pending Live Replica Set Confirmation

- Live WireTiger multi-document rollback and write-conflict behavior under real concurrent MongoDB sessions.
- Live execution of Migration `004` and Migration `005` against a real MongoDB server (verifying partial TTL filter compatibility and index creation).
- Live network-level `UnknownTransactionCommitResult` fault injection.
