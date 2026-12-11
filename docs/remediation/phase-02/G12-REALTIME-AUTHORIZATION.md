# G12 — Realtime authorization and session security

Status: implementation uploaded; final verification pending.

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

## Outstanding verification and limitations
- Confirm full backend rerun on final commit and G12-specific lint.
- Measure event fanout under realistic concurrent connections; live authorization currently incurs an authentication lookup per matching recipient.
- Review event-level cross-aggregate employee permissions and sync pagination (current global candidate limit can omit relevant events). No claim that these are fully resolved.
- Validate public client compatibility with reduced event projection and reconnect behavior.
- Original issue-to-fix mapping not independently verified. Do not mark G12 closed until these checks are complete.
