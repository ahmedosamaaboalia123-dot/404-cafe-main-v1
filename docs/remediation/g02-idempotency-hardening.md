# G02 — Operation identity and recovery safety

Base: 31e2fb53ea291426d7e53d52f83cfcbb059de14a. Audit scope 40–48, 146, 147 and R01–R03.

- Expiration no longer reclaims or changes an active owner's record. Competing callers receive an uncertain outcome without a second execution.
- Failed operations require explicit not-started or transactional-abort evidence before they may be classified as confirmed failures; explicit retry also requires retryable=true. Unproven failures retain their identity as unknown.
- All new operation identities are retained, regardless of response retention. Migration 006 protects surviving legacy records. It cannot recover records already deleted by old TTL rules. Drain old writers before migration and do not run it on production from this branch.
- Compaction rechecks expiration at update time; release is a fenced state transition, not deletion.
- Historical domain records are clues rather than proof of atomic completion. The adapters no longer promote partial evidence to success or reconstruct unverified results. Corrected the MediaAsset import. Automatic historical repair is intentionally disabled pending domain-specific evidence and authorized reconciliation; no business records or balances are changed.
- External execution errors after work starts are ambiguous; transaction errors after the callback returned are conservatively ambiguous. Existing owner and hash constraints remain.

Verification: new real replica-set tests are included in the existing G01 live test runner; existing regression tests were updated to require safer semantics. CI results must be read from GitHub Actions, not inferred. G03 frontend integration, G11 current permission checks for operation status, G06 provider-specific recovery, and full historical domain reconciliation remain outstanding. No merge, deployment or production database access.

## Executed verification

Code revision: 7be14b73941125d6dd7892a8fdc6b179fdc33405
CI: https://github.com/ahmedosamaaboalia123-dot/404-cafe-main-v1/actions/runs/48547227739

| Check | Result |
|---|---|
| Targeted G01/G02 regression | 87 passed |
| Full backend (without live opt-in) | 685 passed, 14 skipped, 0 failed |
| Real replica-set financial and operation tests | 11 passed |
| Replica-set migration/index tests | 3 passed |
| Existing targeted G01 implementation/integration lint | passed |
| Full backend lint | 618 existing errors (unchanged from G01) |
| Frontend tests | 237 passed, 37 failed |
| Frontend lint, contract test, production build | passed |

The 14 skipped live tests were executed in the explicit replica-set steps. The 37 frontend failures match the original baseline by exact test name. The initial G02 run failed due to a syntax error in a modified test name and consequent skipped CI environment preparation; both were corrected before this run. The final CI is not globally green because of baseline frontend and backend lint failures. Scope verification passed; complete release approval remains blocked by these issues and the remaining domain-evidence recovery and authorization limitations described above. No production migration, deployment, or main merge performed.
