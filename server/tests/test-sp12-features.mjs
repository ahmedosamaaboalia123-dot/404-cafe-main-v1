import assert from 'node:assert/strict';
import { calculateEntityDiff } from '../src/platform/audit/diff-engine.js';
import {
  AUDIT_EVENT_DICTIONARY,
  MODULE_LABELS,
  getEventLabel,
  getModuleLabel
} from '../src/modules/audit/action-dictionary.js';
import {
  recordOrderCreatedAudit,
  recordOrderItemsAddedAudit,
  recordOrderKitchenSentAudit,
  recordOrderPaidAudit,
  recordOrderClosedAudit
} from '../src/modules/audit/order-audit.service.js';
import { auditListItemDto, auditDetailsDto, orderAuditListItemDto } from '../src/modules/audit/audit.dto.js';
import { buildPolymorphicAuditQuery } from '../src/modules/audit/audit.queries.js';
import { writeAudit } from '../src/platform/audit/audit-writer.js';
import * as auditPublicService from '../src/modules/audit/audit.public-service.js';

console.log('🧪 Starting Verification Tests for Sprint SP-12 (Orders Audit Log, Lifecycle & DTOs)...');

// 1. AUD-C10: Pure Diff Engine Tests
console.log('1. Testing AUD-C10: Pure Entity Diff Engine...');
const beforeState = {
  name: 'أحمد محمود',
  role: 'كاشير',
  salary: 5000,
  passwordHash: 'secret_hash_123',
  updatedAt: new Date('2026-11-01')
};

const afterState = {
  name: 'أحمد محمود',
  role: 'مشرف وردية',
  salary: 6500,
  department: 'الصالة الرئيسية',
  passwordHash: 'secret_hash_456',
  updatedAt: new Date('2026-11-08')
};

const diffResult = calculateEntityDiff(beforeState, afterState);
assert.equal(diffResult.hasChanges, true);
assert.equal(diffResult.diff.role.type, 'MODIFIED');
assert.equal(diffResult.diff.role.before, 'كاشير');
assert.equal(diffResult.diff.role.after, 'مشرف وردية');
assert.equal(diffResult.diff.salary.before, 5000);
assert.equal(diffResult.diff.salary.after, 6500);
assert.equal(diffResult.diff.department.type, 'ADDED');
assert.equal(diffResult.diff.department.after, 'الصالة الرئيسية');
// Ignored and sensitive fields
assert.equal(diffResult.diff.passwordHash, undefined, 'passwordHash must be omitted from diff');
assert.equal(diffResult.diff.updatedAt, undefined, 'updatedAt must be ignored in diff');
assert.ok(diffResult.summaryAr.includes('تعديل role'), 'Arabic summary must be generated');
console.log('  ✔ Pure Diff Engine accurately tracked property additions, modifications, and ignored internals!');

// 2. AUD-F08: Action & Module Dictionary Tests
console.log('2. Testing AUD-F08: Action & Module Dictionary...');
assert.equal(getEventLabel('ORDER_CREATED'), 'إنشاء وفتح طلب جديد');
assert.equal(getEventLabel('ORDER_PAID'), 'سداد الحساب وإصدار الفاتورة');
assert.equal(getEventLabel('ORDER_CANCELLED'), 'إلغاء الطلب');
assert.equal(getModuleLabel('ORDERS'), 'الطلبات والمبيعات');
assert.equal(getModuleLabel('DRAWER'), 'الخزينة والدرج');
assert.equal(getModuleLabel('EMPLOYEES'), 'الموظفون والصلاحيات');
console.log('  ✔ Action and module dictionaries translate all technical codes to professional Arabic terms!');

// 3. AUD-F02: Comprehensive Order Lifecycle Auditing
console.log('3. Testing AUD-F02: Order Lifecycle Audit Events...');
let orderAuditTrail = [];
const mockContext = {
  nonBlocking: true,
  auditModel: {
    create: async ([doc]) => {
      orderAuditTrail.push(doc);
      return [doc];
    }
  },
  sequenceModel: {
    findOneAndUpdate: async () => ({ value: 5001 })
  }
};

const baseOrder = {
  _id: '507f1f77bcf86cd799439011',
  orderNo: 2045,
  orderType: 'DINE_IN',
  table: { _id: 'tbl_3', name: 'طاولة 3', number: 3 },
  items: [{ productId: 'p1', name: 'أمريكانو', quantity: 1, unitPrice: 35, total: 35 }],
  subtotal: 35,
  total: 35,
  openedAt: new Date(Date.now() - 30 * 60 * 1000)
};

// Step A: Order Created
await recordOrderCreatedAudit(
  {
    order: baseOrder,
    actor: { id: 'cashier_1', name: 'حسام', roleName: 'كاشير' }
  },
  mockContext
);
assert.equal(orderAuditTrail.length, 1);
assert.equal(orderAuditTrail[0].eventType, 'ORDER_CREATED');
assert.equal(orderAuditTrail[0].metadataSafe.orderNo, 2045);

// Step B: Items Added
await recordOrderItemsAddedAudit(
  {
    order: {
      ...baseOrder,
      items: [
        ...baseOrder.items,
        { productId: 'p2', name: 'تشيز كيك', quantity: 1, unitPrice: 65, total: 65 }
      ],
      total: 100
    },
    addedItems: [{ name: 'تشيز كيك', quantity: 1, price: 65 }],
    actor: { id: 'waiter_1', name: 'سعيد', roleName: 'ويتر' }
  },
  mockContext
);
assert.equal(orderAuditTrail.length, 2);
assert.equal(orderAuditTrail[1].eventType, 'ORDER_ITEMS_ADDED');
assert.equal(orderAuditTrail[1].metadataSafe.addedItemsCount, 1);

// Step C: Sent to Kitchen
await recordOrderKitchenSentAudit(
  {
    order: baseOrder,
    actor: { id: 'waiter_1', name: 'سعيد' }
  },
  mockContext
);
assert.equal(orderAuditTrail.length, 3);
assert.equal(orderAuditTrail[2].eventType, 'ORDER_KITCHEN_SENT');

// Step D: Order Paid
await recordOrderPaidAudit(
  {
    order: baseOrder,
    paymentDetails: { paidAmount: 100, paymentMethod: 'VISA', changeAmount: 0 },
    actor: { id: 'cashier_1', name: 'حسام' }
  },
  mockContext
);
assert.equal(orderAuditTrail.length, 4);
assert.equal(orderAuditTrail[3].eventType, 'ORDER_PAID');
assert.equal(orderAuditTrail[3].metadataSafe.paymentMethod, 'VISA');

// Step E: Order Closed
await recordOrderClosedAudit(
  {
    order: baseOrder,
    actor: { id: 'cashier_1', name: 'حسام' }
  },
  mockContext
);
assert.equal(orderAuditTrail.length, 5);
assert.equal(orderAuditTrail[4].eventType, 'ORDER_CLOSED');
assert.ok(orderAuditTrail[4].metadataSafe.durationMinutes >= 0);
console.log('  ✔ Complete 5-stage order lifecycle recorded as immutable sequential audit entries!');

// 4. AUD-F19: Device Fingerprinting and Session Tracking
console.log('4. Testing AUD-F19: Device & Session Tracking Injection...');
let fingerprintCaptured = null;
await writeAudit(
  {
    module: 'ORDERS',
    eventType: 'ORDER_CREATED',
    action: 'فتح طلب من تابلت الصالة',
    actor: { id: 'emp_tab_1', name: 'كاشير التابلت' },
    entity: { type: 'Order', id: 'ord_99' },
    result: 'SUCCESS',
    severity: 'INFO',
    clientFingerprint: 'fp_tablet_hall_a_994',
    deviceId: 'DEV_HALL_TAB_01',
    sessionId: 'SESS_9921_ACTIVE',
    ipAddress: '10.0.0.45'
  },
  {
    auditModel: {
      create: async ([doc]) => {
        fingerprintCaptured = doc;
        return [doc];
      }
    },
    sequenceModel: {
      findOneAndUpdate: async () => ({ value: 7001 })
    },
    nonBlocking: true
  }
);

assert.ok(fingerprintCaptured.metadataSafe.device, 'device metadata must be present');
assert.equal(fingerprintCaptured.metadataSafe.device.fingerprint, 'fp_tablet_hall_a_994');
assert.equal(fingerprintCaptured.metadataSafe.device.deviceId, 'DEV_HALL_TAB_01');
assert.equal(fingerprintCaptured.metadataSafe.device.sessionId, 'SESS_9921_ACTIVE');
assert.equal(fingerprintCaptured.metadataSafe.device.ip, '10.0.0.45');
console.log('  ✔ Device fingerprinting, session ID, and IP address safely injected!');

// 5. AUD-C03: Centralized Audit DTOs
console.log('5. Testing AUD-C03: Centralized Audit DTOs...');
const rawEvent = {
  _id: '507f1f77bcf86cd799439099',
  eventNo: 304,
  eventType: 'ORDER_CREATED',
  module: 'ORDERS',
  action: 'فتح طلب',
  actor: { id: 'e1', name: 'علي' },
  entity: {
    type: 'Order',
    id: 'ord_12',
    snapshot: {
      orderNo: 402,
      orderType: 'TAKEAWAY',
      financials: { total: 185 },
      items: [{ name: 'لاتيه' }, { name: 'كرواسون' }]
    }
  },
  result: 'SUCCESS',
  severity: 'INFO',
  occurredAt: new Date()
};

const listItem = auditListItemDto(rawEvent);
assert.equal(listItem.id, '507f1f77bcf86cd799439099');
assert.equal(listItem.moduleLabel, 'الطلبات والمبيعات');

const orderListItem = orderAuditListItemDto(rawEvent);
assert.equal(orderListItem.orderNo, 402);
assert.equal(orderListItem.orderType, 'TAKEAWAY');
assert.equal(orderListItem.total, 185);
assert.equal(orderListItem.itemsCount, 2);
console.log('  ✔ Centralized DTO mappers cleanly format and project audit items!');

// 6. AUD-C12: Polymorphic Tab Query Builder
console.log('6. Testing AUD-C12: Tab-aware Polymorphic Query Builder...');
const ordersTabQuery = buildPolymorphicAuditQuery({ tab: 'orders' });
assert.equal(ordersTabQuery.module, 'ORDERS');

const eventsTabQuery = buildPolymorphicAuditQuery({ tab: 'events' });
assert.deepEqual(eventsTabQuery.module, { $ne: 'ORDERS' });
console.log('  ✔ Polymorphic Query Builder accurately isolates Orders Tab vs Events Tab!');

// 7. AUD-S12: Public Service Facade Validation
console.log('7. Testing AUD-S12: Public Service Facade...');
assert.equal(typeof auditPublicService.calculateEntityDiff, 'function');
assert.equal(typeof auditPublicService.recordOrderCreatedAudit, 'function');
assert.equal(typeof auditPublicService.recordOrderItemsAddedAudit, 'function');
assert.equal(typeof auditPublicService.recordOrderKitchenSentAudit, 'function');
assert.equal(typeof auditPublicService.recordOrderPaidAudit, 'function');
assert.equal(typeof auditPublicService.recordOrderClosedAudit, 'function');
assert.equal(typeof auditPublicService.orderAuditListItemDto, 'function');
console.log('  ✔ All Sprint SP-12 exports verified in auditPublicService facade!');

console.log('\n🎉 ALL SPRINT SP-12 AUTOMATED VERIFICATION TESTS PASSED 100%!\n');
