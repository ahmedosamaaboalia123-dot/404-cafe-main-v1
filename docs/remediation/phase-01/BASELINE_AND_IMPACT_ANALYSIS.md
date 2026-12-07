# 404 Cafe ERP — Phase 01 Baseline & Impact Analysis

## 1. Repository Baseline

| Attribute | Recorded Value |
| --- | --- |
| Repository | `https://github.com/ahmedosamaaboalia123-dot/404-cafe-main-v1` |
| Branch | `main` |
| Baseline Commit SHA | `2cba6197a5e450dcbd0084f8a6ab8adc8c3d4604` |
| Node.js / npm | `v20.18.0` / `10.8.2` |
| OS / Shell | Windows PowerShell |
| Local `mongod` binary | Not installed (`Get-Command mongod` returned empty) |
| Architecture | Modular Monolith (Express + Mongoose + React + Axios + Zustand + TanStack Query + Socket.IO) |
| API Namespace | `/api/v1` |

### Baseline Test & Lint Snapshot (Before Phase 01 Changes)

- **Backend tests (`npm --prefix server test`):** 57/58 test files passed, 621/622 tests passed (121.64s).
  - Pre-existing failure: `server/tests/payments-invoices.test.js:52` (`accepts CASH only at validation boundary` — legacy assertion predating Module #5 enabling `CARD` in `payment.validation.js`).
- **Frontend tests (`npm --prefix client run test:run`):** 44/64 test files passed, 226/263 tests passed (168.08s, 37 pre-existing UI-text/MSW mismatches outside Phase 01; `client/tests/v1-client.test.js` passed).
- **Backend lint (`npm --prefix server run lint`):** 632 pre-existing lint errors in legacy test/module files. All Phase 01 modified/added code was verified for zero newly introduced lint errors.

---

## 2. Dependency Inventory & Impact Map

### 2.1 Transaction Consumers (`runInTransaction` / `context.session`)

All 34+ domain services using `runInTransaction` or accepting `{ session }` were audited before modifying `server/src/platform/database/transaction.js`:

| Domain Module | Representative Files | Read/Write | Transaction Requirement | Idempotency |
| --- | --- | --- | --- | --- |
| Orders | `orders/order.service.js`, `orders/order-lifecycle.service.js`, `orders/order-cancellation.service.js` | Multi-collection write (Order, OrderItem, Inventory, Audit, Outbox) | Strict atomic transaction | Protected via `idempotentAsyncHandler` |
| Payments & Invoices | `payments/payment.service.js`, `invoices/invoice.service.js` | Multi-collection write (Payment, Order, CashDrawerTransaction, InvoiceSnapshot, Audit, Outbox) | Strict atomic transaction | Protected via `idempotentAsyncHandler` |
| Cash Drawer | `drawer/drawer.service.js`, `drawer/open-shift-warning.service.js` | Multi-collection write (CashDrawerShift, CashDrawerTransaction, Audit, Outbox) | Strict atomic transaction | Protected via `idempotentAsyncHandler` |
| Inventory | `inventory/inventory.service.js`, `inventory/composite-prep.service.js`, `inventory/raw-material.service.js` | Multi-collection write (RawMaterial, Batch, Movement, Allocation, Sequence, Audit, Outbox) | Strict atomic transaction | Protected via `idempotentAsyncHandler` |
| Purchases & Returns | `purchases/purchase.service.js`, `purchase-returns/purchase-return.service.js` | Multi-collection write (Purchase, SupplierAccount, Batch, CashDrawer, Audit, Outbox) | Strict atomic transaction | Protected via `idempotentAsyncHandler` |
| Suppliers | `suppliers/supplier.service.js`, `suppliers/supplier-account.service.js` | Multi-collection write (Supplier, Account, Entry, Metrics, Audit, Outbox) | Strict atomic transaction | Protected via `idempotentAsyncHandler` |
| Delivery & Tables | `delivery/delivery.service.js`, `tables/table-session.service.js`, `table-experience/*` | Multi-collection write + real-time outbox | Strict atomic transaction | Protected via `idempotentAsyncHandler` |
| Employees & Auth | `employees/employee.service.js`, `auth/auth.service.js`, `attendance/attendance.service.js` | Multi-collection write (Employee, Session, Attendance, Audit) | Strict atomic transaction | Selective idempotency |
| Media | `media/media.service.js` | Two-phase upload staging (`UPLOADING -> READY`) + deferred external Cloudinary cleanup | Short DB transaction for state flip only; external I/O outside TX | Protected |

### 2.2 Critical Bugs Confirmed During Inspection

1. **Unsafe standalone transaction fallback (`transaction.js`):** Defaulted `allowStandaloneFallback !== false`, allowing silent non-atomic multi-document writes even in production when MongoDB was not a replica set.
2. **Broken `composite-prep.service.js` session & audit calls:** Passed raw `tx.session` instead of `{ ...context, ...tx }` to `writeAudit` and `enqueueDomainEvent`, and lacked atomic `nextSequence` allocation.
3. **Non-atomic business execution & idempotency completion (`idempotent-handler.js`):** Executed route handler and `completeOperation` in separate operations; a crash between them left `PROCESSING` records orphaned with committed business writes.
4. **Unsafe unconditional `OperationRequest` TTL (`operation-request.model.js`):** 48-hour TTL on `createdAt` purged active `PROCESSING` or unresolved records unconditionally.
5. **Mutable `requestHash` & blind expired-lease reclaim (`idempotency.service.js`):** Allowed overwriting `requestHash` and blindly reclaiming expired `PROCESSING` leases, risking duplicate financial mutations.
6. **Dangerous 1000ms default HTTP timeout (`env.js`) & generic retryable timeout (`response-timeout.js`):** 1s default caused premature timeouts on Atlas transactions and returned retryable `REQUEST_TIMEOUT` even for in-flight mutations.
7. **Unsafe frontend auto-retry & key release (`v1Client.js`, `idempotency.js`):** Auto-retried `503` even for unprotected mutations, released `Idempotency-Key` on `409 DUPLICATE_VALUE`, and stored keys only in memory (lost on reload).
8. **Outbox ownership & fencing gaps (`outbox-publisher.js`, `outbox.job.js`, `event-bus.js`):** Hardcoded `outbox-worker` ID, unguarded `findByIdAndUpdate` in `scheduleRetry`/`moveToDeadLetter`, incomplete claim filter, no `fencingToken`, and duplicate handler invocation on `eventType` + `'*'`.
9. **Overlapping background workers & premature PM2 readiness (`worker-runner.js`, `server.js`, `bootstrap.js`):** Raw `setInterval` with no overlap guard, synchronous `stop()`, unbounded startup request queue, and `process.send('ready')` emitted before MongoDB connected.
10. **Unsafe automatic cash drawer closure (`bootstrap.js` lines 32–50):** On every server boot, silently closed any cash drawer shift open > 24 hours, fabricating `actualClosingBalance = expectedClosingBalance || openingBalance` and marking `reconciliationStatus = 'MATCHED'`.

---

## 3. Scope & Preservation Verification

- **Architecture preserved:** Modular Monolith, Express, Mongoose, React, Axios, Zustand, TanStack Query, Socket.IO, `/api/v1` contract.
- **Business rules preserved:** Zero changes to pricing, taxes, service fees, order statuses, inventory consumption, supplier accounting, or permissions. Only the explicitly authorized removal of unsafe automatic cash drawer closure in `bootstrap.js` was performed.
- **Frontend UI preserved:** No page redesigns, no layout changes, existing Arabic terminology preserved and extended for `UNKNOWN_OPERATION_OUTCOME` and readiness states.
