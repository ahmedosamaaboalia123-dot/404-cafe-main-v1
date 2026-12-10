# G01 — Transaction and request lifecycle hardening

Base: d65aee6796bf12b18950d39c5b9b78b474717c03. Scope: audit issues 38, 39, 49, 61, 62, 63, 71, 76.

## Implementation
- Production database connection and transaction entry fail closed on unsupported topology. Explicit non-production fallback is permitted only before callback invocation, never for protected mutations.
- Reject conflicting inherited sessions, propagate active sessions through AsyncLocalStorage, honor the earliest deadline and combine cancellation signals.
- Preserve explicit drawer, table-session and order versions on retry. Preserve driver transaction error labels; table seeding uses an exact duplicate-index allowlist.
- Prevent late handler invocation after deadline/disconnect; ignore destroyed responses and delegate errors after partially sent headers.
- Keep the existing 15-second HTTP timeout and unknown-outcome semantics.
- Table and product transactional events use committed outbox delivery instead of immediate uncommitted socket fanout. Injected ports and remaining module-specific external effects must still be audited as part of G04/G06.
- Provision only missing legacy collections before checksum-pinned migrations. Preserve explicit index names, distinguish full and partial indexes with the same key pattern, compare numeric TTL values, and correct nine incompatible product sparse/partial index definitions. No migration history was rewritten; no production index was dropped or altered.

## Independent CI evidence

Code revision tested: ae40e43f3ab4cb03f58b6265712cef3e067315fb

GitHub Actions run: https://github.com/ahmedosamaaboalia123-dot/404-cafe-main-v1/actions/runs/48535438919

| Check | Actual result |
|---|---|
| Targeted G01 and Phase 01 regression | 87 passed |
| Full backend suite (without live-test opt-in) | 685 passed, 9 skipped, 0 failed |
| Real MongoDB financial transaction integration (separate opt-in) | 6 passed, 0 failed |
| Existing replica set migration/index integration (separate opt-in) | 3 passed, 0 failed |
| G01 targeted implementation and integration lint | passed |
| Full backend lint | 618 errors; original baseline had 621 |
| Frontend full suite | 237 passed, 37 failed |
| Frontend lint | passed |
| Frontend route contract | 1 passed |
| Frontend production build | passed |

The nine skipped backend tests were executed in the two explicit replica-set steps. Do not count the targeted subset twice. The real tests use a disposable loopback MongoDB 7.0 replica set and isolated synthetic databases. They establish real cash drawer balance/ledger/outbox rollback, concurrent idempotent requests, stale-version protection, atomic completion and cancellation before commit. The migration suite exercises all historical migrations and additive index application on a fresh isolated database.

Baseline run with comparison: https://github.com/ahmedosamaaboalia123-dot/404-cafe-main-v1/actions/runs/48534356387

Baseline backend suite: 674 passed, 3 skipped. Baseline frontend suite: 237 passed, 37 failed. Comparison of exact failed frontend test names between baseline and branch in run 2 found no added or removed failures. Frontend files were not changed. Do not treat the existing 37 frontend failures and repository-wide lint errors as resolved; assign them to the responsible subsequent work packages, with final verification in G25. The CI workflow intentionally remains red when these broad checks fail.

## Acceptance boundaries
G01 targeted and real-database acceptance tests: PASS for exercised scenarios. Full project release acceptance: BLOCKED by pre-existing frontend and repository-wide lint failures and other outstanding work packages. No claim is made that every external provider path or real financial/inventory module has been verified, that in-flight MongoDB commits can always be cancelled, or that all production topology and migration conditions are verified. Preserve unknown-outcome recovery; verify remaining provider and outbox effects in G02/G04/G06. Production deployment, main-branch merge and production migrations were not performed.

## Historical note
The original G01 commit was reviewed in a runtime without GitHub DNS/clone access or installed database dependencies. Subsequent GitHub Actions runs supplied independent execution evidence, replacing that initial testing blocker.
