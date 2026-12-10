# G02 — Operation identity and recovery safety

Base: 31e2fb53ea291426d7e53d52f83cfcbb059de14a. Audit scope 40–48, 146, 147 and R01–R03.

- Expiration no longer reclaims or changes an active owner's record. Competing callers receive an uncertain outcome without a second execution.
- Failed operations require explicit not-started or transactional-abort evidence before they may be classified as confirmed failures; explicit retry also requires retryable=true. Unproven failures retain their identity as unknown.
- All new operation identities are retained, regardless of response retention. Migration 006 protects surviving legacy records. It cannot recover records already deleted by old TTL rules. Drain old writers before migration and do not run it on production from this branch.
- Compaction rechecks expiration at update time; release is a fenced state transition, not deletion.
- Historical domain records are clues rather than proof of atomic completion. The adapters no longer promote partial evidence to success or reconstruct unverified results. Corrected the MediaAsset import. Automatic historical repair is intentionally disabled pending domain-specific evidence and authorized reconciliation; no business records or balances are changed.
- External execution errors after work starts are ambiguous; transaction errors after the callback returned are conservatively ambiguous. Existing owner and hash constraints remain.

Verification: new real replica-set tests are included in the existing G01 live test runner; existing regression tests were updated to require safer semantics. CI results must be read from GitHub Actions, not inferred. G03 frontend integration, G11 current permission checks for operation status, G06 provider-specific recovery, and full historical domain reconciliation remain outstanding. No merge, deployment or production database access.
