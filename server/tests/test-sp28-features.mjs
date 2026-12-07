import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import fs from 'node:fs';
import path from 'node:path';

// Import modules under test
import {
  openShift,
  createCashTransaction,
  closeShift,
  shiftDto,
  transactionDto
} from '../src/modules/drawer/drawer.service.js';
import {
  getCurrentActiveShift,
  current,
  hasOpenShiftForEmployee,
  createSupplierSettlement
} from '../src/modules/drawer/drawer.public-service.js';
import { getDrawerScreen } from '../src/modules/drawer/drawer.queries.js';
import { CashDrawerShift, CashDrawerTransaction } from '../src/modules/drawer/drawer.models.js';
import { hasUnsettledShiftOrders } from '../src/modules/orders/order.public-service.js';
import { hasActiveOccupiedTables } from '../src/modules/tables/tables.public-service.js';
import { closeDrawerSchema } from '../../client/src/modules/admin/drawer/schemas/drawer.schema.js';

let passed = 0;
let failed = 0;

function pass(name) {
  passed++;
  console.log(`  ✅ [PASS] ${name}`);
}

function fail(name, err) {
  failed++;
  console.error(`  ❌ [FAIL] ${name}:`, err.message || err);
}

console.log('================================================================');
console.log('🚀 RUNNING ARCHITECTURAL VERIFICATION SUITE FOR SPRINT 28 (DRW)');
console.log('================================================================\n');

// ---------------------------------------------------------------------------
// SUITE 1: DRW-C12 & DRW-D04 Payment Method Channels & Cash Isolation
// ---------------------------------------------------------------------------
console.log('--- SUITE 1: DRW-C12 & DRW-D04 Payment Method Channels & Cash Isolation ---');

try {
  // Test 1.1: Cash movement increases totalCashIn and expectedClosingBalance
  const mockShift = {
    _id: new mongoose.Types.ObjectId(),
    shiftNo: 'SH-000101',
    drawerKey: 'CAFE_MAIN_DRAWER',
    status: 'OPEN',
    openingBalance: mongoose.Types.Decimal128.fromString('1000.00'),
    totalCashIn: mongoose.Types.Decimal128.fromString('0.00'),
    totalCashOut: mongoose.Types.Decimal128.fromString('0.00'),
    netCashMovement: mongoose.Types.Decimal128.fromString('0.00'),
    expectedClosingBalance: mongoose.Types.Decimal128.fromString('1000.00'),
    transactionCount: 0,
    version: 0,
    save: async () => mockShift
  };

  const recordedEvents = [];
  const mockTxModel = {
    create: async ([doc]) => [{ _id: new mongoose.Types.ObjectId(), ...doc }]
  };
  const mockShiftModel = {
    findOne: () => ({ session: () => mockShift })
  };

  const cashRes = await createCashTransaction(
    {
      shiftId: mockShift._id,
      direction: 'IN',
      amount: '500.00',
      paymentMethod: 'CASH',
      accountingClass: 'SALES',
      description: 'مبيعات نقدية',
      expectedVersion: 0
    },
    {
      actorId: new mongoose.Types.ObjectId(),
      session: {},
      drawerModels: { CashDrawerShift: mockShiftModel, CashDrawerTransaction: mockTxModel },
      enqueueDomainEvent: async (ev) => recordedEvents.push(ev)
    }
  );

  assert.equal(mockShift.expectedClosingBalance.toString(), '1500');
  assert.equal(mockShift.totalCashIn.toString(), '500');
  assert.equal(cashRes.transaction.paymentMethod, 'CASH');
  pass('1.1: Cash transaction increments totalCashIn and physical expectedClosingBalance');
} catch (err) {
  fail('1.1: Cash transaction increments totalCashIn and physical expectedClosingBalance', err);
}

try {
  // Test 1.2: Card/Digital transaction records ledger transaction but DOES NOT alter physical expectedClosingBalance
  const mockShift = {
    _id: new mongoose.Types.ObjectId(),
    shiftNo: 'SH-000102',
    drawerKey: 'CAFE_MAIN_DRAWER',
    status: 'OPEN',
    openingBalance: mongoose.Types.Decimal128.fromString('1000.00'),
    totalCashIn: mongoose.Types.Decimal128.fromString('0.00'),
    totalCashOut: mongoose.Types.Decimal128.fromString('0.00'),
    netCashMovement: mongoose.Types.Decimal128.fromString('0.00'),
    expectedClosingBalance: mongoose.Types.Decimal128.fromString('1000.00'),
    transactionCount: 1,
    version: 0,
    save: async () => mockShift
  };

  const recordedEvents = [];
  const mockTxModel = {
    create: async ([doc]) => [{ _id: new mongoose.Types.ObjectId(), ...doc }]
  };
  const mockShiftModel = {
    findOne: () => ({ session: () => mockShift })
  };

  const cardRes = await createCashTransaction(
    {
      shiftId: mockShift._id,
      direction: 'IN',
      amount: '750.00',
      paymentMethod: 'CARD',
      accountingClass: 'SALES',
      description: 'مبيعات فيزا إلكترونية',
      expectedVersion: 0
    },
    {
      actorId: new mongoose.Types.ObjectId(),
      session: {},
      drawerModels: { CashDrawerShift: mockShiftModel, CashDrawerTransaction: mockTxModel },
      enqueueDomainEvent: async (ev) => recordedEvents.push(ev)
    }
  );

  // Balance must remain strictly 1000.00 because CARD does not enter cash drawer
  assert.equal(mockShift.expectedClosingBalance.toString(), '1000.00');
  assert.equal(mockShift.totalCashIn.toString(), '0.00');
  assert.equal(cardRes.transaction.paymentMethod, 'CARD');
  assert.equal(mockShift.transactionCount, 2);

  const dto = transactionDto(cardRes.transaction);
  assert.equal(dto.paymentMethod, 'CARD');
  assert.equal(dto.amount, '750');
  pass('1.2: Digital (CARD/INSTAPAY/WALLET) records transaction without modifying physical cash float');
} catch (err) {
  fail('1.2: Digital (CARD/INSTAPAY/WALLET) records transaction without modifying physical cash float', err);
}

// ---------------------------------------------------------------------------
// SUITE 2: DRW-C13 Pre-Close Guard Runtime Integration
// ---------------------------------------------------------------------------
console.log('\n--- SUITE 2: DRW-C13 Pre-Close Guard Runtime Integration ---');

try {
  // Test 2.1: public services export guard methods
  assert.equal(typeof hasUnsettledShiftOrders, 'function');
  assert.equal(typeof hasActiveOccupiedTables, 'function');
  pass('2.1: order.public-service and tables.public-service export pre-close guard queries');
} catch (err) {
  fail('2.1: order.public-service and tables.public-service export pre-close guard queries', err);
}

try {
  // Test 2.2: closeShift blocks closure when ordersPort reports unsettled orders
  const shiftId = new mongoose.Types.ObjectId();
  const mockShift = {
    _id: shiftId,
    status: 'OPEN',
    version: 1,
    openingBalance: mongoose.Types.Decimal128.fromString('1000.00'),
    expectedClosingBalance: mongoose.Types.Decimal128.fromString('1000.00')
  };

  const mockContext = {
    session: {},
    drawerModels: {
      CashDrawerShift: {
        findOne: () => ({ session: () => mockShift })
      }
    },
    ordersPort: {
      hasUnsettledShiftOrders: async () => true // Blocked!
    }
  };

  let threw = false;
  try {
    await closeShift(shiftId, { actualClosingBalance: '1000.00', confirmClose: true, expectedVersion: 1 }, mockContext);
  } catch (e) {
    threw = true;
    assert.equal(e.code, 'DRAWER_UNSETTLED_ORDERS');
    assert.equal(e.status, 400);
  }
  assert.equal(threw, true);
  pass('2.2: closeShift rejects closure with 400 DRAWER_UNSETTLED_ORDERS when open orders exist');
} catch (err) {
  fail('2.2: closeShift rejects closure with 400 DRAWER_UNSETTLED_ORDERS when open orders exist', err);
}

try {
  // Test 2.3: closeShift blocks closure when tablesPort reports occupied tables
  const shiftId = new mongoose.Types.ObjectId();
  const mockShift = {
    _id: shiftId,
    status: 'OPEN',
    version: 1,
    openingBalance: mongoose.Types.Decimal128.fromString('1000.00'),
    expectedClosingBalance: mongoose.Types.Decimal128.fromString('1000.00')
  };

  const mockContext = {
    session: {},
    drawerModels: {
      CashDrawerShift: {
        findOne: () => ({ session: () => mockShift })
      }
    },
    ordersPort: {
      hasUnsettledShiftOrders: async () => false
    },
    tablesPort: {
      hasActiveOccupiedTables: async () => true // Blocked!
    }
  };

  let threw = false;
  try {
    await closeShift(shiftId, { actualClosingBalance: '1000.00', confirmClose: true, expectedVersion: 1 }, mockContext);
  } catch (e) {
    threw = true;
    assert.equal(e.code, 'DRAWER_OCCUPIED_TABLES');
    assert.equal(e.status, 400);
  }
  assert.equal(threw, true);
  pass('2.3: closeShift rejects closure with 400 DRAWER_OCCUPIED_TABLES when occupied tables exist');
} catch (err) {
  fail('2.3: closeShift rejects closure with 400 DRAWER_OCCUPIED_TABLES when occupied tables exist', err);
}

// ---------------------------------------------------------------------------
// SUITE 3: DRW-C15 Centralized Cafe Drawer Resolution & Decoupled Actor
// ---------------------------------------------------------------------------
console.log('\n--- SUITE 3: DRW-C15 Centralized Cafe Drawer Resolution & Decoupled Actor ---');

try {
  // Test 3.1: getCurrentActiveShift resolves CAFE_MAIN_DRAWER for any actor
  const openShiftDoc = {
    _id: new mongoose.Types.ObjectId(),
    shiftNo: 'SH-000777',
    drawerKey: 'CAFE_MAIN_DRAWER',
    scopeType: 'BRANCH',
    scopeId: new mongoose.Types.ObjectId(), // Opened by cashier A
    status: 'OPEN',
    version: 2
  };

  const mockModels = {
    CashDrawerShift: {
      findOne: (query) => {
        // Query should match drawerKey: CAFE_MAIN_DRAWER or fallback
        if (query.status === 'OPEN') return openShiftDoc;
        return null;
      }
    }
  };

  // Waiter B calls getCurrentActiveShift
  const waiterActorId = new mongoose.Types.ObjectId();
  const shift = await getCurrentActiveShift({
    actorId: waiterActorId,
    drawerModels: mockModels
  });

  assert.equal(shift.shiftNo, 'SH-000777');
  assert.equal(current, getCurrentActiveShift);
  pass('3.1: getCurrentActiveShift successfully resolves central cafe drawer for decoupled actors (waiters/supervisors)');
} catch (err) {
  fail('3.1: getCurrentActiveShift successfully resolves central cafe drawer for decoupled actors', err);
}

try {
  // Test 3.2: createSupplierSettlement passes paymentMethod to underlying transaction
  const openShiftDoc = {
    _id: new mongoose.Types.ObjectId(),
    shiftNo: 'SH-000778',
    drawerKey: 'CAFE_MAIN_DRAWER',
    status: 'OPEN',
    openingBalance: mongoose.Types.Decimal128.fromString('5000.00'),
    totalCashIn: mongoose.Types.Decimal128.fromString('0.00'),
    totalCashOut: mongoose.Types.Decimal128.fromString('0.00'),
    expectedClosingBalance: mongoose.Types.Decimal128.fromString('5000.00'),
    transactionCount: 0,
    version: 0,
    save: async () => openShiftDoc
  };

  const recordedEvents = [];
  const mockModels = {
    CashDrawerShift: {
      findOne: () => ({ session: () => openShiftDoc })
    },
    CashDrawerTransaction: {
      create: async ([doc]) => [{ _id: new mongoose.Types.ObjectId(), ...doc }]
    }
  };

  const res = await createSupplierSettlement(
    {
      direction: 'OUT',
      amount: '1200.00',
      paymentMethod: 'CASH',
      supplierId: new mongoose.Types.ObjectId(),
      sourceType: 'SUPPLIER_PAYMENT',
      sourceId: 'SUP-99'
    },
    {
      actorId: new mongoose.Types.ObjectId(),
      session: {},
      drawerModels: mockModels,
      enqueueDomainEvent: async (ev) => recordedEvents.push(ev)
    }
  );

  assert.equal(res.transaction.paymentMethod, 'CASH');
  assert.equal(openShiftDoc.expectedClosingBalance.toString(), '3800');
  pass('3.2: createSupplierSettlement consumes central drawer and passes paymentMethod cleanly');
} catch (err) {
  fail('3.2: createSupplierSettlement consumes central drawer and passes paymentMethod cleanly', err);
}

// ---------------------------------------------------------------------------
// SUITE 4: DRW-C16 Domain Events Generation & Outbox Integration
// ---------------------------------------------------------------------------
console.log('\n--- SUITE 4: DRW-C16 Domain Events Generation & Outbox Integration ---');

try {
  // Test 4.1: openShift, createCashTransaction, closeShift emit domain events
  const recordedEvents = [];
  const enqueueMock = async (event) => recordedEvents.push(event);

  const shiftDoc = {
    _id: new mongoose.Types.ObjectId(),
    shiftNo: 'SH-000888',
    drawerKey: 'CAFE_MAIN_DRAWER',
    status: 'OPEN',
    openingBalance: mongoose.Types.Decimal128.fromString('1000.00'),
    totalCashIn: mongoose.Types.Decimal128.fromString('0.00'),
    totalCashOut: mongoose.Types.Decimal128.fromString('0.00'),
    expectedClosingBalance: mongoose.Types.Decimal128.fromString('1000.00'),
    transactionCount: 0,
    version: 0,
    save: async () => shiftDoc
  };

  const mockModels = {
    CashDrawerShift: {
      exists: async () => false,
      create: async ([doc]) => [{ _id: shiftDoc._id, ...doc }],
      findOne: () => ({ session: () => shiftDoc })
    },
    CashDrawerTransaction: {
      create: async ([doc]) => [{ _id: new mongoose.Types.ObjectId(), ...doc }],
      aggregate: () => ({
        session: async () => [{ _id: 'IN', total: mongoose.Types.Decimal128.fromString('200.00') }]
      })
    }
  };

  // 1. Transaction
  await createCashTransaction(
    {
      shiftId: shiftDoc._id,
      direction: 'IN',
      amount: '200.00',
      paymentMethod: 'CASH',
      accountingClass: 'MANUAL',
      description: 'توريد إضافي',
      expectedVersion: 0
    },
    {
      actorId: new mongoose.Types.ObjectId(),
      session: {},
      drawerModels: mockModels,
      enqueueDomainEvent: enqueueMock
    }
  );

  // 2. Close
  await closeShift(
    shiftDoc._id,
    {
      actualClosingBalance: '1200.00',
      confirmClose: true,
      expectedVersion: 0
    },
    {
      actorId: new mongoose.Types.ObjectId(),
      session: {},
      drawerModels: mockModels,
      enqueueDomainEvent: enqueueMock
    }
  );

  assert.equal(recordedEvents.length, 2);
  assert.equal(recordedEvents[0].eventType, 'drawer.cash-movement-recorded');
  assert.equal(recordedEvents[0].payload.paymentMethod, 'CASH');
  assert.equal(recordedEvents[1].eventType, 'drawer.shift-closed');
  assert.equal(recordedEvents[1].payload.actualClosingBalance, '1200');

  pass('4.1: Domain events outbox emission verified for cash-movement-recorded and shift-closed');
} catch (err) {
  fail('4.1: Domain events outbox emission verified for cash-movement-recorded and shift-closed', err);
}

// ---------------------------------------------------------------------------
// SUITE 5: DRW-C18 & DRW-U04 Blind Close Role Modes & Shield
// ---------------------------------------------------------------------------
console.log('\n--- SUITE 5: DRW-C18 & DRW-U04 Blind Close Role Modes & Shield ---');

try {
  const openShiftDoc = {
    _id: new mongoose.Types.ObjectId(),
    shiftNo: 'SH-000999',
    drawerKey: 'CAFE_MAIN_DRAWER',
    status: 'OPEN',
    openingBalance: mongoose.Types.Decimal128.fromString('500.00'),
    totalCashIn: mongoose.Types.Decimal128.fromString('150.00'),
    totalCashOut: mongoose.Types.Decimal128.fromString('50.00'),
    netCashMovement: mongoose.Types.Decimal128.fromString('100.00'),
    expectedClosingBalance: mongoose.Types.Decimal128.fromString('600.00'),
    transactionCount: 2,
    version: 0
  };

  const mockModels = {
    CashDrawerShift: {
      findOne: () => ({
        sort: () => ({
          lean: async () => openShiftDoc
        })
      })
    },
    CashDrawerTransaction: {
      find: () => ({
        sort: () => ({
          limit: () => ({
            lean: async () => []
          })
        })
      })
    },
    DrawerShiftAlert: {
      find: () => ({
        sort: () => ({
          limit: () => ({
            lean: async () => []
          })
        })
      })
    }
  };

  // Test 5.1: Cashier without manage permissions receives isBlind: true
  const cashierContext = {
    actorId: new mongoose.Types.ObjectId(),
    role: 'Cashier',
    permissions: ['drawer.read', 'drawer.move'],
    drawerModels: mockModels
  };

  const cashierScreen = await getDrawerScreen(cashierContext);
  assert.equal(cashierScreen.currentShift.expectedClosingBalance, null);
  assert.equal(cashierScreen.summary.balance, null);
  pass('5.1: Cashier Blind Mode strictly hides expectedClosingBalance and summary.balance in getDrawerScreen');

  // Test 5.2: Supervisor with drawer.manage sees full numbers
  const supervisorContext = {
    actorId: new mongoose.Types.ObjectId(),
    role: 'Supervisor',
    permissions: ['drawer.read', 'drawer.manage'],
    drawerModels: mockModels
  };

  const supervisorScreen = await getDrawerScreen(supervisorContext);
  assert.equal(supervisorScreen.currentShift.expectedClosingBalance, '600');
  assert.equal(supervisorScreen.summary.balance, '600');
  pass('5.2: Supervisor Audit Mode reveals expectedClosingBalance to authorized personnel');
} catch (err) {
  fail('5.1 / 5.2: Blind close role modes in getDrawerScreen', err);
}

// ---------------------------------------------------------------------------
// SUITE 6: DRW-U22 Pre-Close Visual Banner in getDrawerScreen
// ---------------------------------------------------------------------------
console.log('\n--- SUITE 6: DRW-U22 Pre-Close Visual Banner in getDrawerScreen ---');

try {
  const openShiftDoc = {
    _id: new mongoose.Types.ObjectId(),
    shiftNo: 'SH-001000',
    drawerKey: 'CAFE_MAIN_DRAWER',
    scopeType: 'BRANCH',
    scopeId: new mongoose.Types.ObjectId(),
    status: 'OPEN',
    openingBalance: mongoose.Types.Decimal128.fromString('500.00'),
    totalCashIn: mongoose.Types.Decimal128.fromString('0.00'),
    totalCashOut: mongoose.Types.Decimal128.fromString('0.00'),
    netCashMovement: mongoose.Types.Decimal128.fromString('0.00'),
    expectedClosingBalance: mongoose.Types.Decimal128.fromString('500.00'),
    version: 0
  };

  const mockModels = {
    CashDrawerShift: {
      findOne: () => ({
        sort: () => ({
          lean: async () => openShiftDoc
        })
      })
    },
    CashDrawerTransaction: {
      find: () => ({
        sort: () => ({
          limit: () => ({ lean: async () => [] })
        })
      })
    },
    DrawerShiftAlert: {
      find: () => ({
        sort: () => ({
          limit: () => ({ lean: async () => [] })
        })
      })
    }
  };

  // Context with open orders
  const screenBlocked = await getDrawerScreen({
    actorId: new mongoose.Types.ObjectId(),
    drawerModels: mockModels,
    ordersPort: { hasUnsettledShiftOrders: async () => true },
    tablesPort: { hasActiveOccupiedTables: async () => false }
  });

  assert.equal(screenBlocked.preClose.hasUnsettledOrders, true);
  assert.equal(screenBlocked.preClose.hasOccupiedTables, false);
  assert.equal(screenBlocked.preClose.canClose, false);
  pass('6.1: getDrawerScreen accurately flags preClose.hasUnsettledOrders and canClose: false');

  // Context with no blocking items
  const screenClean = await getDrawerScreen({
    actorId: new mongoose.Types.ObjectId(),
    drawerModels: mockModels,
    ordersPort: { hasUnsettledShiftOrders: async () => false },
    tablesPort: { hasActiveOccupiedTables: async () => false }
  });

  assert.equal(screenClean.preClose.hasUnsettledOrders, false);
  assert.equal(screenClean.preClose.hasOccupiedTables, false);
  assert.equal(screenClean.preClose.canClose, true);
  pass('6.2: getDrawerScreen indicates canClose: true when all orders and tables are settled');
} catch (err) {
  fail('6.1 / 6.2: Pre-Close Visual Banner data in getDrawerScreen', err);
}

// ---------------------------------------------------------------------------
// SUITE 7: DRW-C14 & DRW-U12 Sharp Blocking Confirmation Modal & Schema
// ---------------------------------------------------------------------------
console.log('\n--- SUITE 7: DRW-C14 & DRW-U12 Sharp Blocking Confirmation Modal & Schema ---');

try {
  // Test 7.1: Frontend CloseShiftConfirmationModal component exists and satisfies ADR-08
  const modalPath = path.resolve('client/src/modules/admin/drawer/components/CloseShiftConfirmationModal.jsx');
  const modalCssPath = path.resolve('client/src/modules/admin/drawer/components/CloseShiftConfirmationModal.css');
  assert.equal(fs.existsSync(modalPath), true);
  assert.equal(fs.existsSync(modalCssPath), true);

  const modalCode = fs.readFileSync(modalPath, 'utf8');
  assert.match(modalCode, /acknowledged/);
  assert.match(modalCode, /checkbox/);
  assert.match(modalCode, /Escape/);

  const modalCss = fs.readFileSync(modalCssPath, 'utf8');
  assert.match(modalCss, /border-radius:\s*0px\s*!important/);
  assert.match(modalCss, /close-shift-modal-backdrop/);

  pass('7.1: CloseShiftConfirmationModal component & CSS strictly adhere to ADR-08 (0px radius) and ADR-41');

  // Test 7.2: closeDrawerSchema validates and defaults confirmClose
  const validPayload = closeDrawerSchema.safeParse({
    actualClosingBalance: '1500.00',
    expectedVersion: 1
  });
  assert.equal(validPayload.success, true);
  assert.equal(validPayload.data.confirmClose, true);
  pass('7.2: closeDrawerSchema correctly validates payload and defaults confirmClose to true');
} catch (err) {
  fail('7.1 / 7.2: Sharp Blocking Confirmation Modal & Schema', err);
}

// ---------------------------------------------------------------------------
// SUITE 8: DRW-D01, DRW-D02, DRW-D09 Database Indexes & EGP Currency Lock
// ---------------------------------------------------------------------------
console.log('\n--- SUITE 8: DRW-D01, DRW-D02, DRW-D09 Database Indexes & EGP Currency Lock ---');

try {
  // Test 8.1: Check CashDrawerShift indexes
  const shiftIndexes = CashDrawerShift.schema.indexes();
  const hasStatusOpenedAt = shiftIndexes.some(([spec]) => spec.status === 1 && spec.openedAt === -1);
  const hasOpenedAt = shiftIndexes.some(([spec]) => spec.openedAt === -1);

  assert.equal(hasStatusOpenedAt, true);
  assert.equal(hasOpenedAt, true);
  pass('8.1: CashDrawerShift schema has compound index { status: 1, openedAt: -1 } and { openedAt: -1 } (DRW-D01)');

  // Test 8.2: Check CashDrawerTransaction indexes
  const txIndexes = CashDrawerTransaction.schema.indexes();
  const hasCoveredAggregation = txIndexes.some(([spec]) => spec.shiftId === 1 && spec.direction === 1 && spec.amount === 1);
  const hasPaymentMethodCovered = txIndexes.some(
    ([spec]) => spec.shiftId === 1 && spec.direction === 1 && spec.paymentMethod === 1 && spec.amount === 1
  );

  assert.equal(hasCoveredAggregation, true);
  assert.equal(hasPaymentMethodCovered, true);
  pass('8.2: CashDrawerTransaction schema has covered aggregation indexes for closeShift (DRW-D02)');

  // Test 8.3: Currency locked to EGP
  const shiftCurrency = CashDrawerShift.schema.path('currency');
  const txCurrency = CashDrawerTransaction.schema.path('currency');

  assert.deepEqual(shiftCurrency.enumValues, ['EGP']);
  assert.deepEqual(txCurrency.enumValues, ['EGP']);
  assert.equal(shiftCurrency.isRequired, true);
  assert.equal(txCurrency.isRequired, true);
  pass('8.3: CashDrawerShift and CashDrawerTransaction schemas strictly restrict currency to Egyptian Pounds (EGP) (DRW-D09)');
} catch (err) {
  fail('8.1 / 8.2 / 8.3: Database indexes and EGP currency lock', err);
}

// ---------------------------------------------------------------------------
// SUMMARY
// ---------------------------------------------------------------------------
console.log('\n================================================================');
console.log(`🎉 ALL SPRINT 28 TESTS COMPLETED: ${passed} passed, ${failed} failed`);
if (failed === 0) {
  console.log('🛡️  Module 6 (Cash Drawer & Shifts) Phase 2 Fully Hardened & Verified');
}
console.log('================================================================\n');

if (failed > 0) {
  process.exit(1);
}
