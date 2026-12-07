import assert from 'node:assert/strict';
import {
  writeAudit,
  generateAuditCsvString,
  streamAuditCsv,
  UTF8_BOM,
  AUDIT_CSV_HEADERS,
  escapeCsvCell,
  formatEventToCsvRow
} from '../src/modules/audit/audit.public-service.js';
import { AuditEvent } from '../src/platform/audit/audit-event.model.js';
import { validateAuditQueryPort, validateAuditCommandPort } from '../src/modules/audit/audit.ports.js';

console.log('🧪 Starting Verification Tests for Sprint SP-14 (Immutability, Export BOM, Standalone Audit & Modular UI)...');

// 1. AUD-F16 & AUD-C04: Strict Immutability Guard and Schema Sanitization
console.log('1. Testing AUD-F16 & AUD-C04: Model Immutability Pre-Hooks & Schema Sanitization...');
{
  const schemaPaths = Object.keys(AuditEvent.schema.paths);
  assert.ok(!schemaPaths.includes('previousHash'), 'previousHash must be removed from AuditEvent schema');
  assert.ok(!schemaPaths.includes('integrityHash'), 'integrityHash must be removed from AuditEvent schema');

  // Verify pre-hooks are registered
  const updateOneHooks = AuditEvent.schema.s.hooks._pres.get('updateOne');
  const findOneAndUpdateHooks = AuditEvent.schema.s.hooks._pres.get('findOneAndUpdate');
  const deleteOneHooks = AuditEvent.schema.s.hooks._pres.get('deleteOne');

  assert.ok(updateOneHooks && updateOneHooks.length > 0, 'Pre-hook on updateOne must be registered');
  assert.ok(findOneAndUpdateHooks && findOneAndUpdateHooks.length > 0, 'Pre-hook on findOneAndUpdate must be registered');
  assert.ok(deleteOneHooks && deleteOneHooks.length > 0, 'Pre-hook on deleteOne must be registered');

  // Test the hook directly
  const hookObj = updateOneHooks.find((h) => h.fn?.name === 'rejectMutation');
  assert.ok(hookObj, 'rejectMutation hook must be registered');
  let rejected = false;
  try {
    hookObj.fn(function next(err) {
      if (err && err.message.includes('strictly immutable')) rejected = true;
    });
  } catch (err) {
    if (err.message.includes('strictly immutable')) rejected = true;
  }
  assert.ok(rejected, 'Pre-hook must reject modification with immutability error');
  console.log('  ✔ Immutability pre-hooks block updates/deletes and obsolete crypto hashes removed!');
}

// 2. AUD-C01: Flexible Standalone writeAudit without Mandatory Transaction
console.log('2. Testing AUD-C01: Standalone writeAudit Execution...');
{
  // Test requiring transaction when requested
  let threwOnRequire = false;
  try {
    await writeAudit({ eventType: 'TEST' }, { requireTransaction: true, session: null });
  } catch (err) {
    if (err.message.includes('must be written inside the business transaction')) {
      threwOnRequire = true;
    }
  }
  assert.ok(threwOnRequire, 'writeAudit must throw only when requireTransaction is explicitly true');

  // Test standalone write without transaction does NOT throw the transaction error
  let mockDocCreated = null;
  const mockModel = {
    create: async ([payload]) => {
      mockDocCreated = payload;
      return [payload];
    }
  };

  const written = await writeAudit(
    {
      eventType: 'AUTH_LOGIN',
      category: 'SECURITY',
      module: 'AUTH',
      action: 'LOGIN_SUCCESS',
      actor: { id: 'usr_1', name: 'أحمد علي', type: 'EMPLOYEE' },
      entity: { type: 'User', id: 'usr_1' },
      result: 'SUCCESS',
      severity: 'INFO',
      eventNo: 501
    },
    { auditModel: mockModel, session: null }
  );

  assert.ok(written, 'writeAudit should return created document');
  assert.equal(mockDocCreated.eventNo, 501);
  assert.equal(mockDocCreated.actor.name, 'أحمد علي');
  console.log('  ✔ writeAudit executes seamlessly standalone or transactional without artificial blocks!');
}

// 3. AUD-F15: Direct CSV Export with UTF-8 BOM
console.log('3. Testing AUD-F15: Direct CSV Export with UTF-8 BOM (\\uFEFF)...');
{
  // Check BOM constant
  assert.equal(UTF8_BOM, '\uFEFF', 'UTF8_BOM must be exactly \\uFEFF');
  assert.ok(AUDIT_CSV_HEADERS.length >= 10, 'Audit CSV headers must contain all core columns');
  assert.ok(AUDIT_CSV_HEADERS[0].includes('رقم الحدث'), 'First header should be رقم الحدث');

  // Test cell escaping
  assert.equal(escapeCsvCell('Simple'), 'Simple');
  assert.equal(escapeCsvCell('With,Comma'), '"With,Comma"');
  assert.equal(escapeCsvCell('With"Quote'), '"With""Quote"');
  assert.equal(escapeCsvCell('With\nNewline'), '"With\nNewline"');
  assert.equal(escapeCsvCell(null), '');

  // Mock events for CSV generation
  const mockEvents = [
    {
      eventNo: 101,
      occurredAt: new Date('2026-11-08T12:00:00Z'),
      eventType: 'ORDER_CREATED',
      module: 'ORDERS',
      action: 'ORDER_OPENED',
      actor: { name: 'محمد كاشير', employeeCode: 'EMP-01' },
      entity: { type: 'Order', id: 'ord_99' },
      result: 'SUCCESS',
      severity: 'INFO',
      correlationId: 'trace-123',
      reason: 'طلب جديد'
    }
  ];

  const row = formatEventToCsvRow(mockEvents[0]);
  assert.equal(row[0], 101);
  assert.equal(row[4], 'ORDER_OPENED');
  assert.equal(row[5], 'محمد كاشير');
  assert.equal(row[9], 'SUCCESS');

  // Test generateAuditCsvString
  const mockQueryModel = {
    find: () => ({
      sort: () => ({
        lean: async () => mockEvents
      })
    })
  };

  const csvString = await generateAuditCsvString({}, { auditModel: mockQueryModel });
  assert.ok(csvString.startsWith('\uFEFF'), 'CSV string must begin with UTF-8 BOM');
  assert.ok(csvString.includes('محمد كاشير'), 'CSV must contain Arabic text');
  assert.ok(csvString.includes('ORDER_OPENED'), 'CSV must contain action data');

  // Test streamAuditCsv
  const writtenChunks = [];
  const mockHeaders = {};
  const mockRes = {
    setHeader: (key, val) => {
      mockHeaders[key.toLowerCase()] = val;
    },
    write: (chunk) => writtenChunks.push(chunk),
    end: () => {}
  };

  const mockCursorModel = {
    find: () => ({
      sort: () => ({
        lean: () => ({
          cursor: async function* () {
            for (const ev of mockEvents) yield ev;
          }
        })
      })
    })
  };

  await streamAuditCsv({}, mockRes, { auditModel: mockCursorModel });
  assert.ok(mockHeaders['content-type'].includes('text/csv'), 'Content-Type must be text/csv');
  assert.ok(mockHeaders['content-disposition'].includes('attachment'), 'Content-Disposition must be attachment');
  assert.equal(writtenChunks[0], '\uFEFF', 'First chunk sent to stream must be UTF-8 BOM');
  console.log('  ✔ Direct CSV export streams with \\uFEFF BOM and immaculate Arabic character rendering!');
}

// 4. Hexagonal Ports & Facade Integrity
console.log('4. Testing Hexagonal Ports & Architecture Contracts...');
{
  assert.ok(validateAuditQueryPort({
    getAuditScreen: async () => {},
    getAuditEvent: async () => {}
  }), 'AuditQueryPort validation should succeed');

  assert.ok(validateAuditCommandPort({
    recordAuditEvent: async () => {}
  }), 'AuditCommandPort validation should succeed');
  console.log('  ✔ Hexagonal ports contracts valid and enforced!');
}

console.log('\n🎉 ALL SPRINT SP-14 AUTOMATED VERIFICATION TESTS PASSED 100%!\n');
process.exit(0);
