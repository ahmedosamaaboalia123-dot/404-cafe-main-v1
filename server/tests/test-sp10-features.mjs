import assert from 'node:assert/strict';
import { buildOrderAuditSnapshot } from '../src/modules/audit/order-audit.dto.js';
import { recordOrderCancellationAudit, recordItemVoidAudit, recordOrderRefundAudit } from '../src/modules/audit/order-audit.service.js';
import { buildPolymorphicAuditQuery, getAuditScreen } from '../src/modules/audit/audit.queries.js';
import { recordAuditEvent, recordEntityEvent, recordSecurityEvent } from '../src/modules/audit/audit.service.js';
import { validateAuditQueryPort, validateAuditCommandPort } from '../src/modules/audit/audit.ports.js';
import * as auditPublicService from '../src/modules/audit/audit.public-service.js';

console.log('🧪 Starting Verification Tests for Sprint SP-10 (Audit Ledger Services & Ports)...');

// 1. AUD-S15: Test Order Audit Snapshot DTO Builder
console.log('1. Testing AUD-S15: Order Audit Snapshot DTO Isolation...');
const sampleOrder = {
  _id: '507f1f77bcf86cd799439011',
  orderNo: 1042,
  orderType: 'DINE_IN',
  status: 'COMPLETED',
  paymentStatus: 'PAID',
  paymentMethod: 'CASH',
  table: {
    _id: '507f1f77bcf86cd799439022',
    name: 'طاولة 5',
    number: 5,
    zone: 'الصالة الرئيسية'
  },
  customer: {
    _id: '507f1f77bcf86cd799439033',
    name: 'عمرو دياب',
    phone: '01000000000'
  },
  items: [
    {
      productId: '507f1f77bcf86cd799439044',
      name: 'كابتشينو دبل',
      quantity: 2,
      unitPrice: 45,
      total: 90,
      addons: [{ id: 'a1', name: 'حليب شوفان', price: 10 }],
      notes: 'بدون سكر'
    }
  ],
  subtotal: 90,
  tax: 12.6,
  discount: 0,
  serviceFee: 10,
  total: 112.6,
  paidAmount: 120,
  changeAmount: 7.4,
  cashier: {
    id: '507f1f77bcf86cd799439055',
    name: 'أحمد محمود',
    roleName: 'كاشير رئيسي',
    employeeCode: 'EMP-012'
  },
  openedAt: new Date('2026-11-08T10:00:00Z'),
  closedAt: new Date('2026-11-08T10:45:00Z')
};

const snapshot = buildOrderAuditSnapshot(sampleOrder);
assert.ok(snapshot, 'Order snapshot must not be null');
assert.equal(snapshot.orderId, '507f1f77bcf86cd799439011');
assert.equal(snapshot.orderNo, 1042);
assert.equal(snapshot.orderType, 'DINE_IN');
assert.equal(snapshot.financials.total, 112.6);
assert.equal(snapshot.items.length, 1);
assert.equal(snapshot.items[0].addons.length, 1);
assert.equal(snapshot.table.name, 'طاولة 5');
assert.equal(snapshot.cashier.employeeCode, 'EMP-012');
assert.ok(snapshot.snapshotTakenAt, 'Snapshot must have a snapshotTakenAt timestamp');

// Mutation isolation check: Modifying sampleOrder must NOT alter the snapshot
sampleOrder.total = 999999;
assert.equal(snapshot.financials.total, 112.6, 'Snapshot must remain immutable after order changes');
console.log('  ✔ Order snapshot successfully isolates and freezes accounting state!');

// 2. AUD-S17: Test Append-Only Order Lifecycle Auditing
console.log('2. Testing AUD-S17: Append-Only Cancellation & Refund Events...');
let writtenAuditEvents = [];
const mockContext = {
  session: null,
  nonBlocking: true,
  auditModel: {
    create: async ([eventDoc]) => {
      writtenAuditEvents.push(eventDoc);
      return [{ ...eventDoc, _id: '507f1f77bcf86cd799439099' }];
    }
  },
  sequenceModel: {
    findOneAndUpdate: async () => ({ value: 8001 })
  }
};

await recordOrderCancellationAudit(
  {
    order: snapshot,
    reason: 'خطأ في إدخال الأصناف وتفضيل العميل الإلغاء',
    actor: { id: '507f1f77bcf86cd799439055', name: 'أحمد محمود', roleName: 'كاشير' },
    authorizedBy: { id: '507f1f77bcf86cd799439066', name: 'خالد المشرف', roleName: 'مشرف الصالة' }
  },
  mockContext
);

assert.equal(writtenAuditEvents.length, 1);
const cancelEvent = writtenAuditEvents[0];
assert.equal(cancelEvent.module, 'ORDERS');
assert.equal(cancelEvent.eventType, 'ORDER_CANCELLED');
assert.equal(cancelEvent.action, 'إلغاء الطلب');
assert.equal(cancelEvent.severity, 'WARNING');
assert.equal(cancelEvent.entity.type, 'Order');
assert.equal(cancelEvent.metadataSafe.reason, 'خطأ في إدخال الأصناف وتفضيل العميل الإلغاء');
assert.equal(cancelEvent.metadataSafe.authorizedBy.name, 'خالد المشرف');
console.log('  ✔ Order cancellation recorded as forward append-only ledger event!');

await recordItemVoidAudit(
  {
    order: snapshot,
    voidedItem: { productId: 'p1', name: 'شاي أخضر', quantity: 1, unitPrice: 25, total: 25 },
    reason: 'تم طلب الصنف بالخطأ قبل التحضير',
    actor: { id: '507f1f77bcf86cd799439055', name: 'أحمد محمود' }
  },
  mockContext
);

assert.equal(writtenAuditEvents.length, 2);
const voidEvent = writtenAuditEvents[1];
assert.equal(voidEvent.eventType, 'ORDER_ITEM_VOIDED');
assert.equal(voidEvent.metadataSafe.voidedItem.name, 'شاي أخضر');
console.log('  ✔ Item void audit appended sequentially without mutating order history!');

await recordOrderRefundAudit(
  {
    order: snapshot,
    refundDetails: { amount: 50, type: 'PARTIAL', paymentMethod: 'CASH' },
    reason: 'تعويض العميل عن برودة الطلب',
    actor: { id: '507f1f77bcf86cd799439055', name: 'أحمد محمود' }
  },
  mockContext
);

assert.equal(writtenAuditEvents.length, 3);
const refundEvent = writtenAuditEvents[2];
assert.equal(refundEvent.eventType, 'ORDER_REFUNDED');
assert.equal(refundEvent.severity, 'CRITICAL');
assert.equal(refundEvent.metadataSafe.refundAmount, 50);
console.log('  ✔ Order refund appended with high severity and exact financial amount!');

// 3. AUD-D19 & AUD-D09: Test Estimated Count and Projections
console.log('3. Testing AUD-D19 & AUD-D09: Fast Estimated Count & Lean Projections...');
let estimatedCountCalled = false;
let countDocumentsCalled = false;
let selectCalledWith = '';

const mockQueryChain = {
  select: (fields) => {
    selectCalledWith = fields;
    return mockQueryChain;
  },
  sort: () => mockQueryChain,
  skip: () => mockQueryChain,
  limit: () => mockQueryChain,
  lean: async () => [
    {
      _id: '507f1f77bcf86cd799439011',
      eventNo: 101,
      eventType: 'ORDER_CANCELLED',
      module: 'ORDERS',
      action: 'إلغاء الطلب',
      actor: { type: 'EMPLOYEE', id: '507f1f77bcf86cd799439055', name: 'أحمد' },
      entity: { type: 'Order', id: 'ord1' },
      result: 'SUCCESS',
      severity: 'WARNING',
      occurredAt: new Date()
    }
  ]
};

const mockAuditModel = {
  find: () => mockQueryChain,
  estimatedDocumentCount: async () => {
    estimatedCountCalled = true;
    return 150000;
  },
  countDocuments: async () => {
    countDocumentsCalled = true;
    return 25;
  },
  aggregate: async () => []
};

// When filters is empty, estimatedDocumentCount MUST be called
const screenUnfiltered = await getAuditScreen({}, { auditModel: mockAuditModel });
assert.equal(estimatedCountCalled, true, 'estimatedDocumentCount must be invoked for unfiltered screen');
assert.equal(countDocumentsCalled, false, 'countDocuments must NOT be invoked when filters are empty');
assert.equal(screenUnfiltered.pageMeta.totalItems, 150000);
assert.ok(selectCalledWith.includes('eventNo'), 'select() must project eventNo');
assert.ok(!selectCalledWith.includes('metadataSafe'), 'select() must strip heavy metadataSafe from list query');
console.log('  ✔ Fast O(1) estimatedDocumentCount and lean select projections verified!');

// When filters is non-empty, countDocuments MUST be called
estimatedCountCalled = false;
countDocumentsCalled = false;
const screenFiltered = await getAuditScreen({ module: 'ORDERS' }, { auditModel: mockAuditModel });
assert.equal(estimatedCountCalled, false, 'estimatedDocumentCount must not be called when filters are active');
assert.equal(countDocumentsCalled, true, 'countDocuments must be called when filters are active');
assert.equal(screenFiltered.pageMeta.totalItems, 25);
console.log('  ✔ Fallback to indexed countDocuments verified for active filters!');

// 4. AUD-S19: Test Polymorphic Query Builder
console.log('4. Testing AUD-S19: Polymorphic Query Builder Multi-Dimensional Filtering...');
const complexQuery = buildPolymorphicAuditQuery({
  module: 'ORDERS',
  eventType: 'ORDER_CANCELLED',
  actorId: '507f1f77bcf86cd799439055',
  actorType: 'employee',
  result: 'success',
  severity: 'warning',
  from: '2026-11-01T00:00:00Z',
  to: '2026-11-08T23:59:59Z',
  search: 'كابتشينو'
});

assert.equal(complexQuery.module, 'ORDERS');
assert.equal(complexQuery.eventType, 'ORDER_CANCELLED');
assert.equal(complexQuery['actor.id'], '507f1f77bcf86cd799439055');
assert.equal(complexQuery['actor.type'], 'EMPLOYEE');
assert.equal(complexQuery.result, 'SUCCESS');
assert.equal(complexQuery.severity, 'WARNING');
assert.ok(complexQuery.occurredAt.$gte instanceof Date);
assert.ok(complexQuery.occurredAt.$lte instanceof Date);
assert.ok(Array.isArray(complexQuery.$or), 'Search must create $or array matching regex');
console.log('  ✔ Polymorphic Query successfully builds safe indexed MongoDB filter!');

// 5. AUD-D16: Test Direct Safe Internal Audit Service
console.log('5. Testing AUD-D16: Direct Internal Audit Service Facade...');
let serviceRecorded = null;
const directContext = {
  auditModel: {
    create: async ([doc]) => {
      serviceRecorded = doc;
      return [doc];
    }
  },
  sequenceModel: {
    findOneAndUpdate: async () => ({ value: 9005 })
  }
};

await recordAuditEvent(
  {
    module: 'INVENTORY',
    eventType: 'STOCK_ADJUSTMENT',
    action: 'تعديل جرد الحليب',
    actor: { id: 'emp9', type: 'EMPLOYEE', name: 'سامي' },
    entity: { type: 'RawMaterial', id: 'mat1' },
    result: 'SUCCESS',
    severity: 'INFO',
    metadataSafe: { varianceQty: -2 }
  },
  directContext
);

assert.ok(serviceRecorded, 'Direct audit event must be created');
assert.equal(serviceRecorded.module, 'INVENTORY');
assert.equal(serviceRecorded.eventNo, 9005);
console.log('  ✔ Direct internal audit service recorded without Outbox table overhead!');

// 6. AUD-S12: Test Hexagonal Ports and Public Service Facade
console.log('6. Testing AUD-S12: Hexagonal Ports Contracts & Public Service Facade...');
assert.equal(typeof auditPublicService.getAuditScreen, 'function');
assert.equal(typeof auditPublicService.getAuditEvent, 'function');
assert.equal(typeof auditPublicService.getEntityTimeline, 'function');
assert.equal(typeof auditPublicService.buildPolymorphicAuditQuery, 'function');
assert.equal(typeof auditPublicService.recordAuditEvent, 'function');
assert.equal(typeof auditPublicService.recordEntityEvent, 'function');
assert.equal(typeof auditPublicService.recordSecurityEvent, 'function');
assert.equal(typeof auditPublicService.recordOrderCancellationAudit, 'function');
assert.equal(typeof auditPublicService.recordItemVoidAudit, 'function');
assert.equal(typeof auditPublicService.recordOrderRefundAudit, 'function');
assert.equal(typeof auditPublicService.buildOrderAuditSnapshot, 'function');

assert.equal(validateAuditQueryPort(auditPublicService), true);
assert.equal(validateAuditCommandPort(auditPublicService), true);
console.log('  ✔ Hexagonal ports contracts and public service facade 100% compliant!');

console.log('\n🎉 ALL SPRINT SP-10 AUTOMATED VERIFICATION TESTS PASSED 100%!\n');
