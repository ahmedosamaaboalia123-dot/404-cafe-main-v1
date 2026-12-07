# 404 Cafe ERP — Phase 01 Migration & Deployment Guide

> **Notice:** Per Phase 01 constraints, NO production deployment or production database execution was performed during this remediation. Follow this runbook when scheduling the controlled rollout.

## 1. Pre-Deployment Prerequisites

1. **MongoDB Topology Verification:**
   - Production MongoDB **must** run as a Replica Set (`rs0` / MongoDB Atlas cluster) or sharded cluster (`mongos`) with `logicalSessionTimeoutMinutes > 0`.
   - Standalone MongoDB instances are now strictly rejected in `NODE_ENV=production` (`503 TRANSACTIONS_UNAVAILABLE` and `/health/ready` reporting `DOWN`).
2. **Environment Variables:**
   - `HTTP_REQUEST_TIMEOUT_MS`: Defaults to `15000` (15s, valid range `500`–`60000`). If your deployment `.env` previously pinned `HTTP_REQUEST_TIMEOUT_MS=1000`, update it to `15000` (or remove the override to use the new default).
   - `HTTP_SHUTDOWN_GRACE_MS`: Recommended `10000`–`15000` to give in-flight HTTP requests, background workers, and active MongoDB transactions time to drain cleanly.
   - `AUTH_ACCESS_SECRET`, `MEDIA_URL_SECRET`, `CORS_ORIGINS`, `MONGODB_URI`: Must pass `assertProductionReadiness()`.

---

## 2. Additive Database Migration (`004-phase01-idempotency-outbox-indexes.mjs`)

Migration file: `server/src/migrations/004-phase01-idempotency-outbox-indexes.mjs`

### What It Does (Non-Destructive & Idempotent)
1. Drops the legacy unconditional `createdAt_1` TTL index on `operationrequests` (if present).
2. Creates the safe partial TTL index `idx_operation_terminal_ttl` on `operationrequests`:
   - Key: `{ expiresAt: 1 }`
   - Options: `expireAfterSeconds: 0`, `partialFilterExpression: { status: { $in: ['COMPLETED', 'FAILED'] }, expiresAt: { $type: 'date' } }`
3. Backfills `expiresAt` **only** on existing `COMPLETED` (+7 days) and `FAILED` (+24 hours) records that lack `expiresAt`. Never touches `PROCESSING` or `UNKNOWN_OUTCOME` records and deletes zero documents.
4. Creates `jobleases` coordination indexes (`idx_job_lease_name_unique` and `idx_job_lease_ttl`).

### Execution Order
1. Take a verified MongoDB snapshot/backup before running migrations.
2. Run migrations in staging first:
   ```bash
   npm --prefix server run migrate
   ```
3. Verify index drift using the existing index check tool:
   ```bash
   npm --prefix server run check:indexes
   ```
4. Run the read-only data integrity & Phase 01 diagnostic script (detects any historical auto-closed cash drawer shifts and stale/unknown `OperationRequest` records):
   ```bash
   node server/scripts/verify-data-integrity.js
   ```

---

## 3. Application Rollout & PM2 Readiness

1. **Zero-Downtime PM2 Behavior:**
   - `server.js` binds the port immediately for host startup checks, rejects mutating requests with `503 SERVICE_NOT_READY` during `STARTING`, and queues at most `100` read requests.
   - `process.send('ready')` and background workers (`startWorkers`) now start **only after** MongoDB connects, transaction support is verified, and `ensureSystemRoles()` completes.
2. **Controlled Graceful Shutdown Order:**
   - On `SIGTERM` / `SIGINT`:
     1. Lifecycle transitions to `DRAINING` (mutations return `503 SERVICE_DRAINING`, `/health/ready` returns `503`).
     2. Background workers stop scheduling new ticks and drain active ticks (`await workers.stop()`).
     3. Socket.IO detaches.
     4. HTTP server stops accepting new connections and drains in-flight requests within `HTTP_SHUTDOWN_GRACE_MS`.
     5. Active database transactions are awaited (`waitForActiveTransactions()`).
     6. MongoDB disconnects last (`disconnectMongo()`), lifecycle transitions to `STOPPED`.
3. **Frontend Deployment:**
   - Rebuild the client bundle (`npm --prefix client run build`) and deploy alongside the backend.
   - The frontend client is backward-compatible with `/api/v1` and now handles `503 SERVICE_NOT_READY`, `503 SERVICE_DRAINING`, and `503 UNKNOWN_OPERATION_OUTCOME` explicitly.

---

## 4. Rollback Plan

- **Application rollback:** Safe to roll back to the previous commit because all new schema fields (`fencingToken`, `leaseOwner`, `attemptCount`, `lastProgressAt`, `unknownOutcomeAt`, `expiresAt`) and the `jobleases` collection are strictly additive.
- **Database rollback:** Not required for additive fields/indexes. Do NOT re-create the unsafe unconditional `createdAt_1` TTL index on `operationrequests`.
- **Cash drawer operational note:** Removing the unsafe startup auto-close in `bootstrap.js` means shifts open > 24 hours remain `OPEN` and generate shift warnings (`tickShiftWarnings`) until an authorized manager reconciles and closes them manually. Historical shifts previously auto-closed can be audited read-only via `checkAutoClosedShifts()` in `server/scripts/verify-data-integrity.js`.
