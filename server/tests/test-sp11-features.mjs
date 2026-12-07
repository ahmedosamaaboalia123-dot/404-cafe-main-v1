import assert from 'node:assert/strict';
import { AuditEventBuilder } from '../src/platform/audit/audit-event.builder.js';
import {
  recordAdminActionAudit,
  recordAuthActivityAudit,
  recordShiftOperationAudit,
  recordSystemConfigAudit
} from '../src/modules/audit/general-audit.service.js';
import {
  assertCanReadAudit,
  assertCanExportAudit,
  assertCanPurgeAudit
} from '../src/modules/audit/audit.guard.js';
import {
  purgeEphemeralAuditLogs,
  isEventProtectedFromRetention
} from '../src/modules/audit/audit-retention.service.js';
import {
  bufferAuditRecord,
  getAuditBufferStats,
  flushAuditBuffer,
  clearAuditBuffer
} from '../src/platform/audit/audit-resilience.js';
import { getAuditStorageMetrics } from '../src/modules/audit/log-governance.service.js';
import { getShiftAuditSummary } from '../src/modules/audit/audit-summary.service.js';
import { AuditModule } from '../src/modules/audit/audit.module.js';
import * as auditPublicService from '../src/modules/audit/audit.public-service.js';

console.log('🧪 Starting Verification Tests for Sprint SP-11 (General Events Log, Builder & Governance)...');

// 1. AUD-C13: Fluent Audit Event Builder Pattern
console.log('1. Testing AUD-C13: Fluent Audit Event Builder...');
const builder = AuditEventBuilder.create()
  .withModule('EMPLOYEES')
  .withEventType('EMPLOYEE_ROLE_UPDATED')
  .withAction('ترقية الموظف إلى مشرف وردية')
  .byActor({ id: 'emp_admin_1', name: 'المدير العام', roleName: 'مدير' })
  .forEntity('Employee', 'emp_042', { name: 'عمر شريف', role: 'كاشير' })
  .withSeverity('WARNING')
  .withResult('SUCCESS')
  .withMetadata({ department: 'الصالة', promotionDate: '2026-11-08' })
  .withChanges({ role: 'كاشير' }, { role: 'مشرف' }, ['role']);

const builtEvent = builder.build();
assert.equal(builtEvent.module, 'EMPLOYEES');
assert.equal(builtEvent.eventType, 'EMPLOYEE_ROLE_UPDATED');
assert.equal(builtEvent.actor.name, 'المدير العام');
assert.equal(builtEvent.entity.id, 'emp_042');
assert.equal(builtEvent.severity, 'WARNING');
assert.equal(builtEvent.changesSafe.role.before, 'كاشير');
assert.equal(builtEvent.changesSafe.role.after, 'مشرف');
console.log('  ✔ Fluent AuditEventBuilder constructed and sanitized event correctly!');

// 2. AUD-F05: General Audit Ingestion Functions
console.log('2. Testing AUD-F05: General Activity Ingestion Functions...');
let capturedEvents = [];
const mockContext = {
  auditModel: {
    create: async ([doc]) => {
      capturedEvents.push(doc);
      return [doc];
    }
  },
  sequenceModel: {
    findOneAndUpdate: async () => ({ value: 1205 })
  }
};

await recordAdminActionAudit(
  {
    action: 'إعادة ضبط أرقام الطاولات',
    actor: { id: 'admin1', name: 'المدير' },
    details: { section: 'VIP' }
  },
  mockContext
);
assert.equal(capturedEvents.length, 1);
assert.equal(capturedEvents[0].module, 'EMPLOYEES');
assert.equal(capturedEvents[0].action, 'إعادة ضبط أرقام الطاولات');

await recordAuthActivityAudit(
  {
    action: 'محاولة تسجيل دخول فاشلة',
    actor: { id: 'unknown', name: 'مجهول' },
    success: false,
    ip: '192.168.1.100',
    reason: 'كلمة مرور خاطئة'
  },
  mockContext
);
assert.equal(capturedEvents.length, 2);
assert.equal(capturedEvents[1].module, 'AUTH');
assert.equal(capturedEvents[1].result, 'DENIED');
assert.equal(capturedEvents[1].severity, 'WARNING');

await recordShiftOperationAudit(
  {
    action: 'تسليم درج النقدية',
    shiftId: 'shift_99',
    drawerId: 'drawer_1',
    actor: { id: 'emp5', name: 'كاشير الوردية' },
    totals: { cashExpected: 2500, cashActual: 2500 }
  },
  mockContext
);
assert.equal(capturedEvents.length, 3);
assert.equal(capturedEvents[2].module, 'DRAWER');

await recordSystemConfigAudit(
  {
    configKey: 'TAX_RATE',
    before: { rate: 0.14 },
    after: { rate: 0.15 },
    actor: { id: 'admin1', name: 'المدير' }
  },
  mockContext
);
assert.equal(capturedEvents.length, 4);
assert.equal(capturedEvents[3].module, 'SYSTEM');
console.log('  ✔ General audit activities for Admin, Auth, Shift, and Config recorded seamlessly!');

// 3. AUD-F18: RBAC & Permission Guard
console.log('3. Testing AUD-F18: RBAC Security Guards...');
assert.equal(assertCanReadAudit(['audit.read']), true);
assert.equal(assertCanExportAudit(['audit.export']), true);
assert.equal(assertCanPurgeAudit(['audit.purge']), true);

assert.throws(
  () => assertCanReadAudit(['drawer.read']),
  (err) => err.code === 'AUDIT_FORBIDDEN' && err.status === 403
);
assert.throws(
  () => assertCanExportAudit(['audit.read']),
  (err) => err.code === 'AUDIT_EXPORT_FORBIDDEN' && err.status === 403
);
assert.throws(
  () => assertCanPurgeAudit(['audit.export']),
  (err) => err.code === 'AUDIT_PURGE_FORBIDDEN' && err.status === 403
);
console.log('  ✔ RBAC Security Guards enforce sovereign permissions and block unauthorized access!');

// 4. AUD-D05: Audit Retention & Ephemeral Purge
console.log('4. Testing AUD-D05: Audit Retention & Sovereign Protection...');
assert.equal(isEventProtectedFromRetention('ORDERS'), true);
assert.equal(isEventProtectedFromRetention('FINANCE'), true);
assert.equal(isEventProtectedFromRetention('EMPLOYEES'), true);
assert.equal(isEventProtectedFromRetention('DRAWER'), true);
assert.equal(isEventProtectedFromRetention('INVENTORY'), true);
assert.equal(isEventProtectedFromRetention('TELEMETRY'), false);

let deletedFilter = null;
const retentionContext = {
  permissions: ['audit.purge'],
  auditModel: {
    deleteMany: async (filter) => {
      deletedFilter = filter;
      return { deletedCount: 14 };
    }
  }
};

const purgeResult = await purgeEphemeralAuditLogs({ olderThanDays: 60 }, retentionContext);
assert.equal(purgeResult.deletedCount, 14);
assert.deepEqual(deletedFilter.module.$in, ['TELEMETRY', 'SYSTEM_HEARTBEAT', 'DEBUG']);
assert.equal(deletedFilter.severity, 'INFO');
console.log('  ✔ Retention service protects financial ledger and purges ephemeral pings safely!');

// 5. AUD-D17: In-Memory Resilience Buffer
console.log('5. Testing AUD-D17: In-Memory Resilience Queue...');
clearAuditBuffer();
assert.equal(getAuditBufferStats().queueLength, 0);

bufferAuditRecord({ module: 'DRAWER', action: 'حركة مؤقتة 1' });
bufferAuditRecord({ module: 'DRAWER', action: 'حركة مؤقتة 2' });
assert.equal(getAuditBufferStats().queueLength, 2);

let insertedBatch = [];
const flushResult = await flushAuditBuffer({
  auditModel: {
    insertMany: async (docs) => {
      insertedBatch.push(...docs);
      return docs;
    }
  }
});

assert.equal(flushResult.flushedCount, 2);
assert.equal(insertedBatch.length, 2);
assert.equal(getAuditBufferStats().queueLength, 0);
console.log('  ✔ Resilience buffer queues and flushes audit events seamlessly!');

// 6. AUD-S18 & AUD-S20: Log Governance & Shift Audit Summary
console.log('6. Testing AUD-S18 & AUD-S20: Log Governance & Shift Summary...');
const storageMetrics = await getAuditStorageMetrics({
  auditModel: {
    estimatedDocumentCount: async () => 24000
  }
});
assert.equal(storageMetrics.totalDocuments, 24000);
assert.equal(storageMetrics.status, 'HEALTHY');
assert.ok(storageMetrics.estimatedMegabytes > 0);

const shiftSummary = await getShiftAuditSummary(
  {},
  {
    auditModel: {
      countDocuments: async () => 150,
      aggregate: async () => [
        { criticalCount: 2, warningCount: 5, deniedCount: 1, failedCount: 0 }
      ],
      find: () => ({
        select: () => ({
          sort: () => ({
            limit: () => ({
              lean: async () => [{ action: 'إلغاء طلب #104' }]
            })
          })
        })
      })
    }
  }
);

assert.equal(shiftSummary.totalEvents, 150);
assert.equal(shiftSummary.criticalCount, 2);
assert.equal(shiftSummary.warningCount, 5);
assert.equal(shiftSummary.deniedCount, 1);
assert.equal(shiftSummary.recentSensitiveActions.length, 1);
console.log('  ✔ Storage governance metrics and supervisor shift summary computed accurately!');

// 7. AUD-S01: AuditModule Bounded Context
console.log('7. Testing AUD-S01: Sovereign AuditModule Bounded Context...');
assert.equal(AuditModule.name, 'AUDIT_LEDGER');
assert.equal(AuditModule.version, '2.0.0');
assert.equal(typeof AuditModule.router, 'function');
assert.equal(typeof AuditModule.service.recordAdminActionAudit, 'function');
assert.equal(typeof auditPublicService.getAuditStorageMetrics, 'function');
assert.equal(typeof auditPublicService.getShiftAuditSummary, 'function');
console.log('  ✔ AuditModule Bounded Context completely validated!');

console.log('\n🎉 ALL SPRINT SP-11 AUTOMATED VERIFICATION TESTS PASSED 100%!\n');
