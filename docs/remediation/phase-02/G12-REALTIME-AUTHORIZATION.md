# G12 — Realtime authorization and session security

Status: OPEN. Implementation is progressing; final acceptance gates remain.

## Changes
- Explicit employee room permission allowlists and exact public room grants.
- Revalidate socket identities on subscription and before event delivery; reject changed identities and revoked credentials.
- Cap cumulative socket subscriptions at 20; bound pending subscribe requests.
- Apply scoped and unexpired order credentials to HTTP sync; do not fall back from failed employee bearer authentication.
- Project public events to explicit primitive invalidation fields instead of exposing complete internal payloads.
- Clean disconnected connection state.

## Verification evidence
GitHub Actions run 48798993272, commit 2d493a3:
- G12 security unit tests: 4/4 passed.
- Targeted G01/G02: 87/87 passed.
- Live replica set integration: 25/25 passed.
- Financial transactions: 11/11 passed.
- Full backend: 784 passed, one failed, 36 skipped. The failed public sync fixture omitted readExpiresAt; corrected in d514033.
- Frontend build, lint and contract passed; frontend tests and backend global lint failed on both original baseline and remediation branch. Exact failure equivalence not established.

## Additional G12 changes
- Socket handshake now treats employee, table, and tracking credentials as separate inputs. Tracking socket credentials use the same scoped, expiring read lookup as HTTP sync. Active sockets are revalidated before subscription and delivery.
- Shared rooms now require authorization for each event aggregate in both Socket.IO and HTTP sync. Public payment and invoice events cannot leak through an order room. Public and employee payloads expose only approved primitive invalidation fields. Nested outbox data is excluded from both transports.
- Sync queries filter by requested room in MongoDB and page by `createdAt` and `_id`. `nextCursor` gives deterministic continuation across aggregate-specific sequences. The client follows it until exhaustion. `afterSequence` remains accepted for older clients.
- Added indexes for aggregate, order, and table outbox lookups. Apply them in a controlled migration after index diff review.
- A shared eight-slot gate bounds credential checks across connections and publications. The pending queue is capped at 500; overflow rejects publication for durable outbox retry.
- Frontend socket factories send explicit credentials. Subscription failures reach the caller. The table service consumer reads projected `data` fields. The realtime test now asserts cleanup of all three registered listeners.

## Verification on 2026-12-11
- Targeted backend realtime, security, and pagination tests passed, 46/46.
- Simulated load passed at 50, 100, and 500 concurrent sockets with three publications each. Maximum authentication concurrency was eight and no duplicate deliveries were observed. At 50 sockets, 150 deliveries, P50 155.1 ms, P95 282.1 ms, P99 282.4 ms. At 100 sockets, 300 deliveries, P50 303.1 ms, P95 574.4 ms, P99 606.2 ms. At 500 sockets, 1500 deliveries, P50 1319.7 ms, P95 2657.8 ms, P99 2769.8 ms. These are mock lookups and simulated sockets, not real Socket.IO or MongoDB load measurements.
- A disposable local MongoDB replica set passed 11/11 financial integration tests for earlier G01 behavior.
- Frontend production build, lint, and route contract passed. The focused realtime frontend test passed 6/6.
- The unchanged baseline and modified full frontend run both failed 38 tests out of 301. The failing test names matched, but the realtime test failure changed from listener cleanup to the new subscription acknowledgement argument. Both assertions were corrected and the focused realtime suite subsequently passed 6/6. The remaining full-suite failures need separate regression work.
- The first full backend run passed 785 tests, skipped 36, and failed one repository-hygiene check because the ignored `client/.env` was absent in the isolated worktree. Supplying the example test environment let the final full backend run pass 790/790, with 36 skips.
- Repository-wide backend lint reports 604 existing errors. Targeted G12 lint is checked separately.

## Remaining acceptance gates
- Real Socket.IO and MongoDB load runs at 50, 100, and 500 clients, including simultaneous publications, slow database responses, failures, revocation, and reconnects.
- Complete original issue-to-fix mapping and verify every aggregate's intended notification contract with real clients.
- Seeded replica-set pagination verification with unrelated historical events and concurrent inserts; index validation and controlled application.
- Final full test and CI verification on the pushed commit. Keep G12 OPEN until those results meet the definition of done.

Commits: code `4687b6d`, tests and workflow `7ff1828`, documentation `e84f83b`, employee payload projection `6d3b0a8`. G12 CI on the last code commit [run 48804269579](https://github.com/ahmedosamaaboalia123-dot/404-cafe-main-v1/actions/runs/48804269579) passed. General CI [run 48804269590](https://github.com/ahmedosamaaboalia123-dot/404-cafe-main-v1/actions/runs/48804269590) failed in repository-wide backend lint and frontend tests. Its original baseline job failed the same categories. G12 remains OPEN for the remaining acceptance gates above.
