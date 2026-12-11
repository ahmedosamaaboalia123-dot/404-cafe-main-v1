# G07 — employee credential migration

## Deployment (maintenance window required)

1. Stop all old backend instances and writers. Do not perform a rolling deployment across the plaintext and hashed credential schemas.
2. Protect existing backups and arrange retention/credential rotation according to policy: historical backups can contain plaintext credentials. The migration does not rewrite backups or historical audit records.
3. Run the new backend's `npm run migrate` against the intended database, followed by `npm run migrate:status` and the existing index/readiness checks.
4. A failed or interrupted migration remains pending and blocks readiness. Resolve any reported account ID with an authorized password reset, then rerun the migration. Do not delete migration records or bypass readiness.
5. Start only the new application. Existing valid passwords continue to authenticate; administrators can reset passwords but cannot read them. Existing legacy permission definitions and request field names are kept for compatibility.
6. Do not roll back to an older plaintext-authentication binary after migration. An older binary cannot authenticate hashed accounts. Roll forward with compatible code. Restore a protected backup only under a separately approved disaster-recovery plan.

New first-admin provisioning can read `FIRST_ADMIN_PASSWORD` rather than passing a password as a CLI argument. The historical CLI option remains accepted for compatibility, but avoid shell history exposure.

Password hashes use Node's asynchronous scrypt (N=32768, r=8, p=3), random 16-byte salts, a 32-byte derived key and a versioned, bounded encoding. No new dependencies are required. The migration works one account at a time with compare-and-set updates; malformed or conflicting credentials fail closed. Never log password values or expose hashes. Password strength policy, rate limiting, session revocation, and token handling are tracked separately in Phase 02.
