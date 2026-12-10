# G03 — Frontend operation identity (initial implementation)

Base: f8b862a0431bb1b499bad5b8f91e31c31169a18f. Preserve G01/G02 backend behavior. Introduce stable resource slots, block duplicate in-flight/uncertain submissions, keep unresolved evidence through UI reset/remount, and use Web Locks when available. Persist changed records rather than overwriting the full stale map. Bind the employee identity at authentication and preserve request epoch across replays. Restrict ambiguous transport retries and legacy mutation retries. Known G02 scopes are used for core financial hooks. 

Limitations: browser storage read/modify/write is not a transaction across tabs without Web Locks; public checkout and direct API callers still require audit; status UI/reconciliation and complete scope alignment are not included in this initial commit. No claim of complete G03 until verified. No main merge or deployment.

## Follow-up implementation

Added administrator pending-operation status panel, terminal proof validation, known legacy scope compatibility, durable pre-dispatch verification, secondary table mutation hooks, and isolated public checkout storage. Public checkout does not replay or clear ambiguous operations automatically. Public recovery remains manual until an authorized public recovery flow exists. Product scopes aligned with actual handlers. Unprotected routes cannot be recovered using G02 and require domain verification. Cross-browser and browser-storage concurrency without Web Locks remain limitations. The first G03 run (https://github.com/ahmedosamaaboalia123-dot/404-cafe-main-v1/actions/runs/48566125709) passed 4 new tests, 685 backend and 14 live replica-set tests, frontend build/lint/contract; 37 frontend failures matched the original baseline, 618 backend lint errors remain. Follow-up revision requires its own verification.

## Verification of follow-up revision

Code revision: 71ca2369791f0b70b9a0c84aebabcd4735b7862b
CI: https://github.com/ahmedosamaaboalia123-dot/404-cafe-main-v1/actions/runs/48567028616

| Check | Result |
|---|---|
| G03 dedicated tests | 6 passed |
| Full frontend | 243 passed, 37 failed |
| Existing baseline failure names match | yes, all 37 |
| Frontend lint, contract and production build | passed |
| Targeted G01/G02 regressions | 87 passed |
| Full backend | 685 passed, 14 live tests skipped in this step |
| Explicit MongoDB replica set financial tests | 11 passed |
| Explicit MongoDB replica set migration/index tests | 3 passed |
| Full backend lint | 618 pre-existing errors |

Status: implemented and scoped tests passed, not full release approval. Public recovery is manual; direct legacy gateway and unprotected endpoint call sites have not been exhaustively verified; multi-browser duplicate intent and atomic cross-tab storage without Web Locks are not guaranteed. Resource-less operations intentionally permit one unresolved slot per scope/browser or employee. Some non-idempotent routes may require manual domain reconciliation. Current-permission authorization on the recovery endpoint remains assigned to G11. The 37 baseline frontend failures and backend lint remain open. No production migration, deployment, or main merge.

## G03 continuation

Added capability-based checkout status (original phone + UUID v4 key, fixed scope, no token replay), explicit completed-order acknowledgement, conservative rollback classification, public append/cancel/receive/review durable keys, preparation and table proposal fallback tracking, and principal-wide Web Locks serialization. Same-key server dedup remains G02; independent browser instances cannot infer that two separately created intents represent the same real-world purchase. Public action status recovery and full legacy call-site inventory remain open. No production deploy. CI pending for this revision.

### Verification of checkout continuation

Run https://github.com/ahmedosamaaboalia123-dot/404-cafe-main-v1/actions/runs/48570087581: 688 ordinary backend tests, 14 explicit replica-set tests, 8 G03 frontend tests, 245 total frontend passes, 37 baseline frontend failures, 618 baseline backend lint errors. Frontend lint, contract, build passed. Added order-action status endpoint with current order action credential guard, restricted scope and no payload return; tracking UI can verify and acknowledge pending actions. Final verification pending for this follow-up.

## Continuation verification (2026-12-10)

Revision 5c55d643c983473add84ed7301e1f3972c17565d; https://github.com/ahmedosamaaboalia123-dot/404-cafe-main-v1/actions/runs/48571124119

- Backend 689 passed, 14 live tests skipped in ordinary suite and all 14 passed in explicit replica-set steps (703 distinct backend tests).
- G01/G02 targeted regressions 87 passed; G03 checkout and public action recovery 4 backend tests passed.
- Frontend 247 passed, 37 failed, exact same failure names as original main baseline (237 passed, 37 failed); G03 identity 8 tests and public action API 1 test passed, as well as the customer action UI regression suite. Two intermediate component tests had expected the obsolete component-generated key argument; updated to test the actual API ownership and outbound key persistence without weakening behavioral assertions.
- Frontend lint, contract and production build passed. Backend lint remains 618 existing errors (original main baseline 621).

Verified within implemented scope, not fully closed. Public checkout and customer order actions can now be inspected without replaying sensitive tokens or reissuing mutations. The existing guest table gateway still generates new keys for direct calls; delivery commands lack backend idempotent handlers; other legacy direct callers require exhaustive audit. The same server actor/scope/key deduplicates across browsers, but separately generated intents on unrelated browsers cannot be safely inferred equivalent. Principal-wide Web Locks only apply within supporting browser profiles, not across devices or browsers lacking Web Locks. Full coverage requires explicit shared workflow intent identity and a cross-device coordination contract, and review of unprotected server endpoints. No production deployment or main merge.

## G03 continuation — delivery and guest transport

Delivery and cancellation decision routes now participate in G02 atomic idempotency. Delivery API owns tracked keys and uses stable versioned command identity across devices with the same actor. Table guest writes use durable public keys scoped by a one-way session-token digest; deprecated direct table order/service calls delegate to actual V1 proposal/service routes. Legacy gateway isolates public credentials and rejects stale administrator responses. Table recovery endpoint and full direct-call policy follow in the next commit. No production deployment.
