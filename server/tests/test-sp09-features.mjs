import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { AuditEvent } from '../src/platform/audit/audit-event.model.js';
import { buildActorSnapshot, sanitizeAuditPayload, validateAuditStructure } from '../src/platform/audit/audit-domain.core.js';
import { formatCairoAuditDateTime } from '../src/shared/utils/date-time-formatter.js';
import { screenQuery, listQuery } from '../src/modules/audit/audit.validation.js';
import { getAuditEvent } from '../src/modules/audit/audit.queries.js';

console.log('🧪 Starting Verification Tests for Sprint SP-09 (Audit Ledger Core & Indexing)...');

// Test 1: AUD-F06 - Actor Snapshot Construction
console.log('1. Testing AUD-F06: Actor Snapshot Schema & Construction...');
const actor = buildActorSnapshot(
  { id: '65f2a1b9c8d7e6f5a4b3c2d1', name: 'أحمد محمود', roleName: 'كاشير رئيسي', employeeCode: 'EMP-001' },
  { actorType: 'EMPLOYEE' }
);
assert.equal(actor.name, 'أحمد محمود');
assert.equal(actor.roleName, 'كاشير رئيسي');
assert.equal(actor.employeeCode, 'EMP-001');
assert.equal(actor.type, 'EMPLOYEE');
console.log('  ✔ Actor snapshot correctly extracts and preserves identity fields!');

// Test 2: AUD-F07 - Cairo Timezone Formatting
console.log('2. Testing AUD-F07: Cairo Timezone Formatter...');
const testDate = new Date('2026-11-08T12:30:00.000Z');
const formatted = formatCairoAuditDateTime(testDate);
assert.ok(formatted.dateStr.includes('2026'));
assert.ok(formatted.timeStr.includes('م') || formatted.timeStr.includes('ص'));
assert.equal(typeof formatted.fullStr, 'string');
assert.ok(!formatted.fullStr.includes('NaN'));
console.log('  ✔ Cairo DateTime Formatter generates valid Arabic timestamp without NaN!');

// Test 3: AUD-F20 - PII Sanitization & Zero-Throw Validation
console.log('3. Testing AUD-F20: PII Deep Sanitization & Validation...');
const rawData = {
  employeeId: '123',
  passwordPlainText: 'SuperSecret123',
  token: 'eyJhbGciOi...',
  metadata: {
    nestedPassword: 'hiddenPassword',
    notes: 'Safe normal notes'
  }
};
const clean = sanitizeAuditPayload(rawData);
assert.equal(clean.passwordPlainText, '[REDACTED]');
assert.equal(clean.token, '[REDACTED]');
assert.equal(clean.metadata.nestedPassword, '[REDACTED]');
assert.equal(clean.metadata.notes, 'Safe normal notes');
console.log('  ✔ Deep PII Sanitizer successfully redacts sensitive fields at any depth!');

assert.throws(() => validateAuditStructure({}), /Audit event missing mandatory field/);
assert.ok(validateAuditStructure({
  eventType: 'TEST_EVENT',
  module: 'employees',
  action: 'UPDATE',
  result: 'SUCCESS',
  severity: 'INFO'
}));
console.log('  ✔ Audit Structure Validator enforces mandatory audit pillars!');

// Test 4: AUD-C09 - Validation Schema Limit Ceiling (10, 25, 50, 100)
console.log('4. Testing AUD-C09: Pagination Contracts Limit (10 to 100)...');
for (const limit of [10, 25, 50, 100]) {
  const result = screenQuery.safeParse({ limit, page: 1 });
  assert.ok(result.success, `limit ${limit} should be accepted by screenQuery`);
  assert.equal(result.data.limit, limit);

  const listResult = listQuery.safeParse({ limit, page: 1 });
  assert.ok(listResult.success, `limit ${limit} should be accepted by listQuery`);
}
console.log('  ✔ Pagination validation schema supports 10, 25, 50, 100 seamlessly!');

// Test 5: AUD-C09 - ObjectId Guard in getAuditEvent
console.log('5. Testing AUD-C09: ObjectId Guard against CastError...');
try {
  await getAuditEvent('non_object_id_string', { auditModel: AuditEvent });
  assert.fail('Should have thrown AUDIT_NOT_FOUND');
} catch (err) {
  assert.equal(err.code, 'AUDIT_NOT_FOUND');
  assert.equal(err.status, 404);
}
console.log('  ✔ Invalid ObjectId correctly rejected with 404 instead of CastError!');

// Test 6: AUD-C09 - Compound Index Verification
console.log('6. Testing AUD-C09: Compound Indexes on AuditEvent Schema...');
const indexes = AuditEvent.schema.indexes();
const indexKeys = indexes.map(([spec]) => Object.keys(spec).join('_'));
assert.ok(indexKeys.some(k => k.includes('occurredAt')));
assert.ok(indexKeys.some(k => k.includes('module') && k.includes('occurredAt')));
assert.ok(indexKeys.some(k => k.includes('actor.id') && k.includes('occurredAt')));
assert.ok(indexKeys.some(k => k.includes('severity') && k.includes('occurredAt')));
console.log('  ✔ Compound index definitions present on schema for sub-15ms queries!');

console.log('\n🎉 ALL SPRINT SP-09 AUTOMATED VERIFICATION TESTS PASSED 100%!');
