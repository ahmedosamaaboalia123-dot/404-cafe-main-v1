# G01 — Transaction and request lifecycle hardening

Base: d65aee6796bf12b18950d39c5b9b78b474717c03. Scope: audit issues 38, 39, 49, 61, 62, 63, 71, 76.

## Changes
- Fail closed for unsupported production MongoDB topology during connection and transaction start. Explicit development/test fallback is only allowed before callback invocation and never for an inherited protected scope.
- Reject conflicting inherited sessions, propagate explicit active sessions through AsyncLocalStorage, preserve earliest deadline and combine cancellation signals.
- Preserve the drawer's explicitly supplied expectedVersion across retries and validate inherited sessions. Preserve driver transaction labels. Existing explicitly authorized version auto-resolution is not removed.
- Prevent late async handler invocation and idempotent business execution after timeout/disconnect; response helpers ignore destroyed responses; partial-response errors delegate to Express.
- Retain the existing 15-second default and unknown-outcome semantics.

## Verification and limits
New targeted Vitest/Supertest regressions are included. Full repository test execution is blocked in the reviewing runtime: GitHub DNS/clone unavailable, dependencies and MongoDB replica set absent. A dependency-free policy smoke test was executed locally separately (5 passing assertions groups); the full transaction, HTTP, migration and real financial rollback scenarios remain unverified. No production database, deployment or main-branch changes are authorized here. The MongoDB driver still controls commit retries; deadline checks cannot guarantee an in-flight commit is cancelled. Repository-wide external effects and any remaining raw response paths require further caller audit; media staging is G06, outbox/audit is G04. Do not treat this commit as a completed production acceptance gate.
