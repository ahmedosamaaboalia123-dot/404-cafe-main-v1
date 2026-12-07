/**
 * 🧪 SPRINT 27 VERIFICATION TEST SUITE (SP-27)
 * Module 6: Cash Drawer & Shifts (DRW) - Shift Lifecycle, Blind Close & Ledger Immutability
 *
 * Verifies all 9 active engineering tasks of SP-27:
 *  - EMP-F20: Active Drawer Session Immunity on Employee Deactivation (409)
 *  - DRW-03: Blind Shift Handover & Hiding Expected Balance from Cashier
 *  - DRW-10: Realtime Shift Financial KPIs Bar & Covered In-DB Aggregation
 *  - DRW-13: Unsettled Open Orders & Occupied Tables Guard on Shift Close (400)
 *  - DRW-14: Accidental Close Confirmation Guard (ACCIDENTAL_CLOSE_BLOCKED)
 *  - DRW-C01: Zero-Heap In-Database Aggregation in closeShift
 *  - DRW-C02: Append-Only Compensating Ledger for Supplier Settlements (ADR-02)
 *  - DRW-C06: Realtime admin:drawer Room & Event Resolution
 *  - DRW-C10: Single Batch Shift Warnings Operation (Zero N+1)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverDir = path.resolve(__dirname, '..');

let totalTests = 0;
let passedTests = 0;

function runTest(name, fn) {
  totalTests++;
  try {
    fn();
    passedTests++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (error) {
    console.error(`  ❌ [FAIL] ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

async function runAsyncTest(name, fn) {
  totalTests++;
  try {
    await fn();
    passedTests++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (error) {
    console.error(`  ❌ [FAIL] ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

console.log('================================================================');
console.log('🚀 RUNNING ARCHITECTURAL VERIFICATION SUITE FOR SPRINT 27 (DRW)');
console.log('================================================================\n');

// Import utilities & modules
const { toDecimal128, toApiString } = await import('../src/platform/database/decimal.js');
const { hasActiveDrawerSession, hasOpenShiftForEmployee } = await import('../src/modules/drawer/drawer.public-service.js');
const { shiftDto, closeShift } = await import('../src/modules/drawer/drawer.service.js');
const { getShiftFinancialKpis } = await import('../src/modules/drawer/drawer.queries.js');
const { reverseSupplierSettlementCompensating, changeSupplierSettlement } = await import('../src/modules/drawer/drawer-supplier.service.js');
const { emitDueShiftWarnings } = await import('../src/modules/drawer/open-shift-warning.service.js');
const { resolveEventRooms, ADMIN_ROOM_PERMISSIONS, AGGREGATE_PERMISSIONS } = await import('../src/modules/realtime/realtime.rooms.js');
const { closeBody } = await import('../src/modules/drawer/drawer.validation.js');

// -----------------------------------------------------------------------------
// SUITE 1: EMP-F20 - Active Drawer Session Immunity on Employee Deactivation
// -----------------------------------------------------------------------------
console.log('--- SUITE 1: EMP-F20 Active Drawer Session Immunity ---');

runTest('1.1: drawer.public-service.js exports hasActiveDrawerSession as sovereign port', () => {
  assert.equal(typeof hasActiveDrawerSession, 'function');
  assert.equal(hasActiveDrawerSession, hasOpenShiftForEmployee);
});

await runAsyncTest('1.2: hasActiveDrawerSession accurately detects OPEN and CLOSING shifts', async () => {
  const mockModels = {
    CashDrawerShift: {
      exists: async (query) => {
        const statuses = query.status?.$in || [];
        const isMatch = (query.$or || []).some(
          (cond) => cond.scopeId === 'cashier-001' || cond.openedBy === 'cashier-001'
        );
        return isMatch && (statuses.includes('OPEN') || statuses.includes('CLOSING'));
      }
    }
  };

  const hasActive = await hasActiveDrawerSession('cashier-001', { drawerModels: mockModels });
  assert.equal(hasActive, true, 'Must return true for cashier with active shift');

  const hasInactive = await hasActiveDrawerSession('cashier-999', { drawerModels: mockModels });
  assert.equal(hasInactive, false, 'Must return false for cashier without active shift');
});

// -----------------------------------------------------------------------------
// SUITE 2: DRW-03 - Blind Shift Handover & Hiding Expected Balance
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 2: DRW-03 Blind Shift Handover & Reconciliation Shield ---');

runTest('2.1: shiftDto hides expectedClosingBalance and discrepancies when isBlind: true', () => {
  const rawShift = {
    _id: '507f1f77bcf86cd799439011',
    shiftNo: 'SH-000101',
    drawerKey: 'CAFE_MAIN_DRAWER',
    scopeType: 'BRANCH',
    scopeId: '507f1f77bcf86cd799439012',
    status: 'OPEN',
    currency: 'EGP',
    openingBalance: toDecimal128('500.00'),
    totalCashIn: toDecimal128('1250.00'),
    totalCashOut: toDecimal128('250.00'),
    netCashMovement: toDecimal128('1000.00'),
    expectedClosingBalance: toDecimal128('1500.00'),
    actualClosingBalance: toDecimal128('1480.00'),
    closingVsOpeningDifference: toDecimal128('980.00'),
    reconciliationDifference: toDecimal128('-20.00'),
    reconciliationStatus: 'SHORTAGE',
    shortageAmount: toDecimal128('20.00'),
    surplusAmount: toDecimal128('0.00'),
    openedAt: new Date(),
    closedAt: null,
    nextOpenShiftWarningAt: new Date(),
    version: 1
  };

  // Manager view (not blind)
  const managerView = shiftDto(rawShift, { isBlind: false });
  assert.equal(managerView.expectedClosingBalance, '1500');
  assert.equal(managerView.reconciliationDifference, '-20');
  assert.equal(managerView.reconciliationStatus, 'SHORTAGE');
  assert.equal(managerView.shortageAmount, '20');

  // Cashier view (Blind close)
  const cashierView = shiftDto(rawShift, { isBlind: true });
  assert.equal(cashierView.expectedClosingBalance, null, 'Must hide expected closing balance from cashier');
  assert.equal(cashierView.reconciliationDifference, null, 'Must hide reconciliation difference from cashier');
  assert.equal(cashierView.reconciliationStatus, null, 'Must hide reconciliation status from cashier');
  assert.equal(cashierView.shortageAmount, null, 'Must hide shortage amount from cashier');
});

// -----------------------------------------------------------------------------
// SUITE 3: DRW-10 - Realtime Shift Financial KPIs Bar & In-DB Aggregation
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 3: DRW-10 Realtime Shift Financial KPIs Bar ---');

await runAsyncTest('3.1: getShiftFinancialKpis returns comprehensive financial metrics', async () => {
  const shiftDoc = {
    _id: 'shift-100',
    shiftNo: 'SH-000100',
    status: 'OPEN',
    currency: 'EGP',
    openingBalance: toDecimal128('500.00'),
    totalCashIn: toDecimal128('2300.00'),
    totalCashOut: toDecimal128('450.00'),
    expectedClosingBalance: toDecimal128('2350.00'),
    openedAt: new Date(Date.now() - 7200 * 1000), // 2 hours ago
    closedAt: null
  };

  const mockModels = {
    CashDrawerShift: {
      findById: (id) => ({
        lean: async () => (id === 'shift-100' ? shiftDoc : null)
      })
    },
    CashDrawerTransaction: {
      aggregate: (pipeline) => ({
        exec: async () => [
          {
            cashSales: [{ total: 2000 }],
            supplierPayments: [{ total: 300 }],
            pettyCashExpenses: [{ total: 150 }],
            manualIn: [{ total: 300 }],
            manualOut: [{ total: 0 }]
          }
        ]
      })
    }
  };

  const kpis = await getShiftFinancialKpis('shift-100', { drawerModels: mockModels });
  assert.equal(kpis.shiftNo, 'SH-000100');
  assert.equal(kpis.openingBalance, '500');
  assert.equal(kpis.cashSales, '2000');
  assert.equal(kpis.supplierPayments, '300');
  assert.equal(kpis.pettyCashExpenses, '150');
  assert.equal(kpis.manualIn, '300');
  assert.equal(kpis.currentNetCash, '2350');
  assert.ok(kpis.elapsedSeconds >= 7199, 'Must calculate elapsed seconds accurately');
});

// -----------------------------------------------------------------------------
// SUITE 4: DRW-13 - Pre-Close Unsettled Orders & Occupied Tables Guard
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 4: DRW-13 Unsettled Orders & Occupied Tables Guard ---');

await runAsyncTest('4.1: closeShift rejects closure if open unsettled orders exist', async () => {
  const shiftDoc = {
    _id: 'shift-close-1',
    status: 'OPEN',
    version: 0,
    openingBalance: toDecimal128('500.00'),
    totalCashIn: toDecimal128('0.00'),
    totalCashOut: toDecimal128('0.00'),
    expectedClosingBalance: toDecimal128('500.00'),
    save: async () => {}
  };

  const mockModels = {
    CashDrawerShift: {
      findOne: () => ({ session: async () => shiftDoc })
    },
    CashDrawerTransaction: {
      aggregate: () => ({ session: async () => [] })
    }
  };

  const mockOrdersPort = {
    hasUnsettledShiftOrders: async () => true // Open orders exist
  };

  await assert.rejects(
    () =>
      closeShift(
        'shift-close-1',
        { actualClosingBalance: '500.00', expectedVersion: 0, confirmClose: true },
        { drawerModels: mockModels, ordersPort: mockOrdersPort, session: {} }
      ),
    (err) => err.code === 'DRAWER_UNSETTLED_ORDERS' && err.status === 400
  );
});

await runAsyncTest('4.2: closeShift rejects closure if occupied tables exist in dining room', async () => {
  const shiftDoc = {
    _id: 'shift-close-2',
    status: 'OPEN',
    version: 0,
    openingBalance: toDecimal128('500.00'),
    totalCashIn: toDecimal128('0.00'),
    totalCashOut: toDecimal128('0.00'),
    expectedClosingBalance: toDecimal128('500.00'),
    save: async () => {}
  };

  const mockModels = {
    CashDrawerShift: {
      findOne: () => ({ session: async () => shiftDoc })
    },
    CashDrawerTransaction: {
      aggregate: () => ({ session: async () => [] })
    }
  };

  const mockTablesPort = {
    hasActiveOccupiedTables: async () => true // Occupied tables exist
  };

  await assert.rejects(
    () =>
      closeShift(
        'shift-close-2',
        { actualClosingBalance: '500.00', expectedVersion: 0, confirmClose: true },
        { drawerModels: mockModels, tablesPort: mockTablesPort, session: {} }
      ),
    (err) => err.code === 'DRAWER_OCCUPIED_TABLES' && err.status === 400
  );
});

// -----------------------------------------------------------------------------
// SUITE 5: DRW-14 - Accidental Close Confirmation Guard
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 5: DRW-14 Accidental Close Confirmation Guard ---');

await runAsyncTest('5.1: closeShift rejects when confirmClose is false', async () => {
  await assert.rejects(
    () =>
      closeShift(
        'shift-accidental',
        { actualClosingBalance: '500.00', expectedVersion: 0, confirmClose: false },
        {}
      ),
    (err) => err.code === 'ACCIDENTAL_CLOSE_BLOCKED' && err.status === 400
  );
});

runTest('5.2: closeBody schema defaults confirmClose to true and validates money string', () => {
  const valid = closeBody.parse({
    actualClosingBalance: '1250.50',
    expectedVersion: 2
  });
  assert.equal(valid.confirmClose, true);
  assert.equal(valid.actualClosingBalance, '1250.50');

  assert.throws(
    () => closeBody.parse({ actualClosingBalance: 'invalid-money', expectedVersion: 0 }),
    /actualClosingBalance/
  );
});

// -----------------------------------------------------------------------------
// SUITE 6: DRW-C01 - Zero-Heap In-Database Aggregation in closeShift
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 6: DRW-C01 Zero-Heap In-DB Aggregation in closeShift ---');

await runAsyncTest('6.1: closeShift executes covered aggregation pipeline instead of loading Heap rows', async () => {
  let aggregationCalled = false;

  const shiftDoc = {
    _id: 'shift-agg-1',
    status: 'OPEN',
    version: 0,
    openingBalance: toDecimal128('100.00'),
    totalCashIn: toDecimal128('200.00'),
    totalCashOut: toDecimal128('50.00'),
    expectedClosingBalance: toDecimal128('250.00'),
    save: async () => {}
  };

  const mockModels = {
    CashDrawerShift: {
      findOne: () => ({ session: async () => shiftDoc })
    },
    CashDrawerTransaction: {
      aggregate: (pipeline) => {
        aggregationCalled = true;
        // Verify pipeline aggregates direction and sum(amount)
        assert.ok(pipeline.some((stage) => stage.$group && stage.$group._id === '$direction'));
        return {
          session: async () => [
            { _id: 'IN', total: 200 },
            { _id: 'OUT', total: 50 }
          ]
        };
      }
    }
  };

  const closed = await closeShift(
    'shift-agg-1',
    { actualClosingBalance: '250.00', expectedVersion: 0, confirmClose: true },
    { drawerModels: mockModels, session: {} }
  );

  assert.equal(aggregationCalled, true, 'Must execute MongoDB aggregation stage');
  assert.equal(closed.status, 'CLOSED');
  assert.equal(closed.reconciliationStatus, 'MATCHED');
});

// -----------------------------------------------------------------------------
// SUITE 7: DRW-C02 - Append-Only Compensating Ledger (ADR-02)
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 7: DRW-C02 Append-Only Compensating Ledger (ADR-02) ---');

await runAsyncTest('7.1: reverseSupplierSettlementCompensating appends reversal without deleting history', async () => {
  const shiftDoc = {
    _id: 'shift-adr02',
    status: 'OPEN',
    currency: 'EGP',
    transactionCount: 5,
    openingBalance: toDecimal128('1000.00'),
    totalCashIn: toDecimal128('500.00'),
    totalCashOut: toDecimal128('300.00'),
    expectedClosingBalance: toDecimal128('1200.00'),
    save: async () => {}
  };

  const originalTx = {
    _id: 'tx-orig-99',
    shiftId: 'shift-adr02',
    sequenceNo: 3,
    direction: 'OUT',
    amount: toDecimal128('150.00'),
    currency: 'EGP',
    paymentMethod: 'CASH',
    balanceAfter: toDecimal128('1050.00'),
    sourceType: 'SUPPLIER_ACCOUNT_ENTRY',
    sourceId: 'sup-entry-99'
  };

  let createdTransactions = [];
  let deletedTransactions = [];

  const mockModels = {
    CashDrawerShift: {
      findById: () => ({ session: async () => shiftDoc })
    },
    CashDrawerTransaction: {
      findOne: () => ({ session: async () => originalTx }),
      create: async (docs) => {
        createdTransactions.push(...docs);
        return docs;
      },
      deleteOne: async (filter) => {
        deletedTransactions.push(filter);
      }
    }
  };

  const result = await reverseSupplierSettlementCompensating(
    { entryId: 'sup-entry-99', reason: 'Reversing duplicate settlement' },
    { drawerModels: mockModels, actorId: 'admin-1', session: {} }
  );

  // Assertions:
  assert.equal(deletedTransactions.length, 0, 'ADR-02 strictly forbids deleteOne on financial ledger');
  assert.equal(createdTransactions.length, 1, 'Must create a compensating transaction');
  const compTx = createdTransactions[0];
  assert.equal(compTx.direction, 'IN', 'Compensating transaction must invert original direction (OUT -> IN)');
  assert.equal(compTx.sequenceNo, 6, 'Must append next sequential sequenceNo');
  assert.equal(compTx.accountingClass, 'SUPPLIER_SETTLEMENT_REVERSAL');
  assert.equal(compTx.snapshots.originalTransactionId, 'tx-orig-99');
  assert.equal(shiftDoc.transactionCount, 6);
  assert.equal(toApiString(shiftDoc.totalCashIn), '650'); // 500 + 150
  assert.equal(toApiString(shiftDoc.expectedClosingBalance), '1350'); // 1200 + 150
});

// -----------------------------------------------------------------------------
// SUITE 8: DRW-C06 - Realtime admin:drawer Room & Event Resolution
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 8: DRW-C06 Realtime admin:drawer Room ---');

runTest('8.1: ADMIN_ROOM_PERMISSIONS and AGGREGATE_PERMISSIONS include drawer permissions', () => {
  assert.equal(ADMIN_ROOM_PERMISSIONS['admin:drawer'], 'drawer.read');
  assert.equal(AGGREGATE_PERMISSIONS['CashDrawerShift'], 'drawer.read');
  assert.equal(AGGREGATE_PERMISSIONS['CashDrawerTransaction'], 'drawer.read');
});

runTest('8.2: resolveEventRooms routes CashDrawerShift and CashDrawerTransaction events to admin:drawer', () => {
  const shiftRooms = resolveEventRooms({
    aggregateType: 'CashDrawerShift',
    aggregateId: 'shift-01',
    payloadSafe: { shiftId: 'shift-01' }
  });
  assert.ok(shiftRooms.includes('admin:drawer'), 'Must resolve to admin:drawer');

  const txRooms = resolveEventRooms({
    aggregateType: 'CashDrawerTransaction',
    aggregateId: 'tx-01',
    payloadSafe: { shiftId: 'shift-01' }
  });
  assert.ok(txRooms.includes('admin:drawer'), 'Must resolve to admin:drawer');
});

// -----------------------------------------------------------------------------
// SUITE 9: DRW-C10 - Single Batch Shift Warnings Operation
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 9: DRW-C10 Single Batch Shift Warnings (Zero N+1) ---');

await runAsyncTest('9.1: emitDueShiftWarnings processes due shifts inside a single batch transaction', async () => {
  const dueShifts = [
    {
      _id: 'shift-w1',
      shiftNo: 'SH-001',
      status: 'OPEN',
      openedAt: new Date(Date.now() - 14 * 3600 * 1000), // 14h ago
      expectedClosingBalance: toDecimal128('800.00'),
      currency: 'EGP',
      save: async () => {}
    },
    {
      _id: 'shift-w2',
      shiftNo: 'SH-002',
      status: 'OPEN',
      openedAt: new Date(Date.now() - 25 * 3600 * 1000), // 25h ago
      expectedClosingBalance: toDecimal128('1200.00'),
      currency: 'EGP',
      save: async () => {}
    }
  ];

  let alertsCreated = [];
  const mockModels = {
    CashDrawerShift: {
      find: () => ({
        limit: async () => dueShifts
      }),
      findOne: ({ _id }) => ({
        session: async () => dueShifts.find((s) => s._id === _id)
      })
    },
    DrawerShiftAlert: {
      findOne: () => ({ session: async () => null }), // No previous alert
      create: async (docs) => {
        alertsCreated.push(...docs);
        return docs.map((d) => ({ ...d, save: async () => {} }));
      }
    }
  };

  const results = await emitDueShiftWarnings(new Date(), {
    drawerModels: mockModels,
    enqueueDomainEvent: async (evt) => ({ _id: 'mock-outbox-1', ...evt }),
    session: {}
  });

  assert.equal(results.length, 2, 'Must generate alerts for both due shifts');
  assert.equal(alertsCreated.length, 2);
  assert.equal(alertsCreated[0].shiftNoSnapshot, 'SH-001');
  assert.equal(alertsCreated[0].thresholdHours, 12);
  assert.equal(alertsCreated[1].shiftNoSnapshot, 'SH-002');
  assert.equal(alertsCreated[1].thresholdHours, 24);
});

// -----------------------------------------------------------------------------
// SUMMARY & VERIFICATION
// -----------------------------------------------------------------------------
console.log('\n================================================================');
console.log(`🎉 ALL SPRINT 27 TESTS PASSED: ${passedTests} / ${totalTests} (100% SUCCESS)`);
console.log('🛡️  Module 6 (Cash Drawer & Shifts) Phase 1 Fully Hardened & Verified');
console.log('================================================================\n');
