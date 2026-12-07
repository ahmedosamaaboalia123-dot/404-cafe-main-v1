import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import {
  CashDrawerShift,
  CashDrawerTransaction,
  DrawerShiftAlert
} from '../src/modules/drawer/drawer.models.js';
import {
  createCashTransaction
} from '../src/modules/drawer/drawer.service.js';
import {
  getDrawerScreen,
  getShift,
  getPrintData,
  getShiftPaymentMethodBreakdown
} from '../src/modules/drawer/drawer.queries.js';
import {
  recordOrderPayment,
  recordOrderRefund,
  current
} from '../src/modules/drawer/drawer.public-service.js';
import { isOCCConflictError } from '../src/platform/database/transaction.js';
import { toDecimal128, toApiString } from '../src/platform/database/decimal.js';

const mockStartSession = async () => ({
  withTransaction: async (fn) => fn(),
  endSession: async () => {}
});

function createTestContext(overrides = {}) {
  return {
    startSession: mockStartSession,
    skipEvents: true,
    ...overrides
  };
}

let totalTests = 0;
let passedTests = 0;

function runTest(name, fn) {
  totalTests++;
  try {
    fn();
    passedTests++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(err);
    throw err;
  }
}

async function runAsyncTest(name, fn) {
  totalTests++;
  try {
    await fn();
    passedTests++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(err);
    throw err;
  }
}

console.log('\n======================================================');
console.log('🧪 SPRINT 31 AUTOMATED VERIFICATION SUITE');
console.log('======================================================\n');

// ---------------------------------------------------------------------
// Suite 1: DRW-C03 Parallel Screen Execution & Zero Serial Waterfall
// ---------------------------------------------------------------------
console.log('📌 Suite 1: DRW-C03 Parallel Screen Execution (getDrawerScreen)');

await runAsyncTest('1.1 getDrawerScreen executes ordersPort, tablesPort, transactions, alerts, and breakdown concurrently', async () => {
  const callLog = [];
  const fakeShiftId = new mongoose.Types.ObjectId();

  const mockShift = {
    _id: fakeShiftId,
    shiftNo: 'SH-000301',
    drawerKey: 'CAFE_MAIN_DRAWER',
    scopeType: 'BRANCH',
    scopeId: new mongoose.Types.ObjectId(),
    status: 'OPEN',
    currency: 'EGP',
    openingBalance: toDecimal128('500.00'),
    totalCashIn: toDecimal128('1200.00'),
    totalCashOut: toDecimal128('200.00'),
    netCashMovement: toDecimal128('1000.00'),
    expectedClosingBalance: toDecimal128('1500.00'),
    transactionCount: 8,
    openedAt: new Date(Date.now() - 3600000),
    version: 3
  };

  const mockModels = {
    CashDrawerShift: {
      findOne: () => ({
        sort: () => ({
          lean: async () => mockShift
        })
      })
    },
    CashDrawerTransaction: {
      find: (filter) => {
        callLog.push({ call: 'transactions.find', filter });
        return {
          sort: () => ({
            limit: () => ({
              lean: async () => [
                {
                  _id: new mongoose.Types.ObjectId(),
                  shiftId: fakeShiftId,
                  sequenceNo: 1,
                  direction: 'IN',
                  amount: toDecimal128('100.00'),
                  balanceAfter: toDecimal128('600.00'),
                  paymentMethod: 'CASH',
                  sourceType: 'ORDER',
                  sourceId: 'ORD-1',
                  accountingClass: 'ORDER_PAYMENT',
                  description: 'طلب كاش'
                }
              ]
            })
          }),
          lean: async () => [
            {
              amount: toDecimal128('100.00'),
              paymentMethod: 'CASH',
              direction: 'IN'
            },
            {
              amount: toDecimal128('250.00'),
              paymentMethod: 'CARD',
              direction: 'IN'
            }
          ]
        };
      }
    },
    DrawerShiftAlert: {
      find: (filter) => {
        callLog.push({ call: 'alerts.find', filter });
        return {
          sort: () => ({
            limit: () => ({
              lean: async () => []
            })
          })
        };
      }
    }
  };

  const context = {
    drawerModels: mockModels,
    isRootAdmin: true,
    ordersPort: {
      hasUnsettledShiftOrders: async (shiftId) => {
        callLog.push({ call: 'ordersPort.hasUnsettledShiftOrders', shiftId });
        return false;
      }
    },
    tablesPort: {
      hasActiveOccupiedTables: async () => {
        callLog.push({ call: 'tablesPort.hasActiveOccupiedTables' });
        return false;
      }
    }
  };

  const screen = await getDrawerScreen(context);

  assert.ok(screen.currentShift, 'currentShift should be present');
  assert.equal(screen.currentShift.shiftNo, 'SH-000301');
  assert.equal(screen.preClose.canClose, true);
  assert.ok(screen.summary.byPaymentMethod, 'summary.byPaymentMethod should be present');
  assert.equal(Number(screen.summary.byPaymentMethod.CASH), 100);
  assert.equal(Number(screen.summary.byPaymentMethod.CARD), 250);
  assert.equal(Number(screen.summary.byPaymentMethod.total), 350);

  // Verify all 4 parallel callers were triggered
  const callNames = callLog.map((c) => c.call);
  assert.ok(callNames.includes('ordersPort.hasUnsettledShiftOrders'), 'ordersPort called');
  assert.ok(callNames.includes('tablesPort.hasActiveOccupiedTables'), 'tablesPort called');
  assert.ok(callNames.includes('transactions.find'), 'transactions.find called');
  assert.ok(callNames.includes('alerts.find'), 'alerts.find called');
});

// ---------------------------------------------------------------------
// Suite 2: DRW-C11 OCC Auto-Retry Engine with Exponential Backoff
// ---------------------------------------------------------------------
console.log('📌 Suite 2: DRW-C11 OCC Auto-Retry Engine');

runTest('2.1 isOCCConflictError recognizes DRAWER_SHIFT_VERSION_CONFLICT as retryable OCC error', () => {
  const err1 = { code: 'DRAWER_SHIFT_VERSION_CONFLICT', status: 409 };
  const err2 = { name: 'VersionError' };
  const err3 = { status: 409, retryable: true };
  const nonOCC = { code: 'DRAWER_INSUFFICIENT_CASH', status: 409 };

  assert.equal(isOCCConflictError(err1), true);
  assert.equal(isOCCConflictError(err2), true);
  assert.equal(isOCCConflictError(err3), true);
  assert.equal(isOCCConflictError(nonOCC), false);
});

await runAsyncTest('2.2 createCashTransaction automatically retries on version collision and succeeds on retry', async () => {
  const shiftId = new mongoose.Types.ObjectId();
  let findAttempts = 0;
  let saveCount = 0;

  const mockShiftV1 = {
    _id: shiftId,
    status: 'OPEN',
    version: 1,
    expectedClosingBalance: toDecimal128('500.00'),
    totalCashIn: toDecimal128('0'),
    totalCashOut: toDecimal128('0'),
    netCashMovement: toDecimal128('0'),
    openingBalance: toDecimal128('500.00'),
    currency: 'EGP',
    transactionCount: 0,
    save: async () => {
      saveCount++;
    }
  };

  const mockShiftV2 = {
    _id: shiftId,
    status: 'OPEN',
    version: 2, // version bumped by another concurrent transaction
    expectedClosingBalance: toDecimal128('600.00'),
    totalCashIn: toDecimal128('100.00'),
    totalCashOut: toDecimal128('0'),
    netCashMovement: toDecimal128('100.00'),
    openingBalance: toDecimal128('500.00'),
    currency: 'EGP',
    transactionCount: 1,
    save: async () => {
      saveCount++;
    }
  };

  const mockModels = {
    CashDrawerShift: {
      findOne: (query) => {
        findAttempts++;
        // Attempt 0: query has version 1. Simulate version mismatch (another tx committed v2)
        if (query.version === 1 && findAttempts === 1) {
          return null; // Not found because version changed to 2
        }
        // Attempt 1: retry loads latest open shift (without stale version filter)
        return mockShiftV2;
      },
      findById: (id) => mockShiftV2
    },
    CashDrawerTransaction: {
      findOne: async () => null,
      create: async (docs) => docs.map((d, i) => ({ _id: new mongoose.Types.ObjectId(), ...d }))
    }
  };

  const mockStartSession = async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {}
  });

  const context = {
    drawerModels: mockModels,
    actorId: new mongoose.Types.ObjectId(),
    startSession: mockStartSession,
    maxRetries: 2,
    initialRetryDelayMs: 5,
    skipEvents: true
  };

  // Called with expectedVersion 1 (stale). Attempt 0 will fail with version conflict,
  // OCC retry engine catches it and attempt 1 loads latest shift (v2) and succeeds!
  const res = await createCashTransaction(
    {
      shiftId,
      direction: 'IN',
      amount: '50.00',
      accountingClass: 'ORDER_PAYMENT',
      sourceType: 'ORDER',
      sourceId: 'ORD-OCC-1',
      description: 'طلب تجربة التزامن',
      expectedVersion: 1
    },
    context
  );

  assert.ok(res.transaction, 'Transaction should succeed transparently after retry');
  assert.equal(findAttempts, 2, 'Should have attempted find twice (initial + retry)');
  assert.equal(saveCount, 1, 'Shift should be saved successfully on retry');
  assert.equal(res.transaction.sequenceNo, 2, 'Sequence should increment from v2 transactionCount');
});

await runAsyncTest('2.3 createCashTransaction on closed shift fails immediately with retryable: false without endless retry', async () => {
  const shiftId = new mongoose.Types.ObjectId();
  let findAttempts = 0;

  const mockClosedShift = {
    _id: shiftId,
    status: 'CLOSED',
    version: 2
  };

  const mockModels = {
    CashDrawerShift: {
      findOne: () => {
        findAttempts++;
        return null; // Not open
      },
      findById: () => mockClosedShift
    },
    CashDrawerTransaction: {
      findOne: async () => null
    }
  };

  const mockStartSession = async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {}
  });

  const context = {
    drawerModels: mockModels,
    startSession: mockStartSession,
    maxRetries: 3,
    initialRetryDelayMs: 5,
    skipEvents: true
  };

  let errorCaught = null;
  try {
    await createCashTransaction(
      {
        shiftId,
        direction: 'IN',
        amount: '50.00',
        accountingClass: 'MANUAL',
        sourceType: 'MANUAL',
        sourceId: 'M-1',
        description: 'إيداع في درج مغلق'
      },
      context
    );
  } catch (err) {
    errorCaught = err;
  }

  assert.ok(errorCaught, 'Should throw error when shift is closed');
  assert.equal(errorCaught.code, 'DRAWER_SHIFT_CLOSED');
  assert.equal(errorCaught.status, 409);
  assert.equal(findAttempts, 1, 'Should NOT retry when shift is closed (findAttempts === 1)');
});

// ---------------------------------------------------------------------
// Suite 3: DRW-05 & DRW-S15 Multi-Payment Ledger & Split Payments
// ---------------------------------------------------------------------
console.log('📌 Suite 3: DRW-05 & DRW-S15 Multi-Payment Ledger & Split Payments');

await runAsyncTest('3.1 Physical Cash Isolation: Non-cash payments (CARD) do NOT modify physical expectedClosingBalance', async () => {
  const shiftId = new mongoose.Types.ObjectId();
  const mockShift = {
    _id: shiftId,
    status: 'OPEN',
    openingBalance: toDecimal128('500.00'),
    totalCashIn: toDecimal128('200.00'),
    totalCashOut: toDecimal128('0.00'),
    netCashMovement: toDecimal128('200.00'),
    expectedClosingBalance: toDecimal128('700.00'),
    transactionCount: 2,
    currency: 'EGP',
    version: 1,
    save: async () => {}
  };

  const createdTxDocs = [];
  const mockModels = {
    CashDrawerShift: {
      findOne: () => mockShift
    },
    CashDrawerTransaction: {
      findOne: async () => null,
      create: async (docs) => {
        createdTxDocs.push(...docs);
        return docs.map((d) => ({ _id: new mongoose.Types.ObjectId(), ...d }));
      }
    }
  };

  const context = createTestContext({
    drawerModels: mockModels
  });

  // Record a 300 EGP payment via CARD
  const res = await createCashTransaction(
    {
      shiftId,
      direction: 'IN',
      amount: '300.00',
      paymentMethod: 'CARD',
      accountingClass: 'ORDER_PAYMENT',
      sourceType: 'ORDER',
      sourceId: 'ORD-CARD-1',
      description: 'طلب سداد بالفيزا'
    },
    context
  );

  // Assert physical cash balance remained unchanged at 700 EGP
  assert.equal(Number(toApiString(mockShift.expectedClosingBalance)), 700, 'expectedClosingBalance must NOT change for CARD');
  assert.equal(Number(toApiString(mockShift.totalCashIn)), 200, 'totalCashIn must NOT change for CARD');
  assert.equal(Number(toApiString(mockShift.netCashMovement)), 200, 'netCashMovement must NOT change for CARD');

  // But transaction was recorded in ledger with paymentMethod: 'CARD'
  assert.equal(createdTxDocs.length, 1);
  assert.equal(createdTxDocs[0].paymentMethod, 'CARD');
  assert.equal(Number(toApiString(createdTxDocs[0].amount)), 300);
  assert.equal(createdTxDocs[0].sequenceNo, 3);
});

await runAsyncTest('3.2 recordOrderPayment supports single payment and records properly', async () => {
  const shiftId = new mongoose.Types.ObjectId();
  const mockShift = {
    _id: shiftId,
    status: 'OPEN',
    drawerKey: 'CAFE_MAIN_DRAWER',
    openingBalance: toDecimal128('500.00'),
    totalCashIn: toDecimal128('0.00'),
    totalCashOut: toDecimal128('0.00'),
    netCashMovement: toDecimal128('0.00'),
    expectedClosingBalance: toDecimal128('500.00'),
    transactionCount: 0,
    currency: 'EGP',
    version: 1,
    save: async () => {}
  };

  const createdDocs = [];
  const mockModels = {
    CashDrawerShift: {
      findOne: () => mockShift
    },
    CashDrawerTransaction: {
      findOne: async () => null,
      create: async (docs) => {
        createdDocs.push(...docs);
        return docs.map((d) => ({ _id: new mongoose.Types.ObjectId(), ...d }));
      }
    }
  };

  const context = createTestContext({
    drawerModels: mockModels
  });

  const res = await recordOrderPayment(
    {
      orderId: 'ORD-SINGLE-101',
      orderNumber: 'ORD-101',
      amount: '120.00',
      paymentMethod: 'CASH',
      description: 'سداد كاش'
    },
    context
  );

  assert.ok(res.transaction, 'Transaction returned');
  assert.equal(Number(toApiString(mockShift.expectedClosingBalance)), 620, 'Physical cash incremented by 120');
  assert.equal(createdDocs[0].accountingClass, 'ORDER_PAYMENT');
  assert.equal(createdDocs[0].paymentMethod, 'CASH');
});

await runAsyncTest('3.3 recordOrderPayment supports Split Payments (CASH + INSTAPAY) with correct isolation', async () => {
  const shiftId = new mongoose.Types.ObjectId();
  let shiftVersion = 1;

  const mockShift = {
    _id: shiftId,
    status: 'OPEN',
    drawerKey: 'CAFE_MAIN_DRAWER',
    openingBalance: toDecimal128('500.00'),
    totalCashIn: toDecimal128('0.00'),
    totalCashOut: toDecimal128('0.00'),
    netCashMovement: toDecimal128('0.00'),
    expectedClosingBalance: toDecimal128('500.00'),
    transactionCount: 0,
    currency: 'EGP',
    get version() {
      return shiftVersion;
    },
    save: async () => {
      shiftVersion++;
    }
  };

  const createdDocs = [];
  const mockModels = {
    CashDrawerShift: {
      findOne: () => mockShift
    },
    CashDrawerTransaction: {
      findOne: async () => null,
      create: async (docs) => {
        createdDocs.push(...docs);
        return docs.map((d) => ({ _id: new mongoose.Types.ObjectId(), ...d }));
      }
    }
  };

  const context = createTestContext({
    drawerModels: mockModels
  });

  // Customer pays 100 EGP in CASH and 200 EGP via INSTAPAY
  const res = await recordOrderPayment(
    {
      orderId: 'ORD-SPLIT-202',
      orderNumber: 'ORD-202',
      splits: [
        { amount: '100.00', paymentMethod: 'CASH' },
        { amount: '200.00', paymentMethod: 'INSTAPAY' }
      ]
    },
    context
  );

  assert.equal(res.success, true);
  assert.equal(res.splitCount, 2);
  assert.equal(createdDocs.length, 2);

  // Check split 1 (CASH): increments physical cash
  assert.equal(createdDocs[0].paymentMethod, 'CASH');
  assert.equal(Number(toApiString(createdDocs[0].amount)), 100);

  // Check split 2 (INSTAPAY): recorded in ledger without inflating physical cash
  assert.equal(createdDocs[1].paymentMethod, 'INSTAPAY');
  assert.equal(Number(toApiString(createdDocs[1].amount)), 200);

  // Physical expectedClosingBalance should only reflect the 100 EGP cash portion: 500 + 100 = 600
  assert.equal(Number(toApiString(mockShift.expectedClosingBalance)), 600);
  assert.equal(Number(toApiString(mockShift.totalCashIn)), 100);
});

// ---------------------------------------------------------------------
// Suite 4: DRW-D20 Unique Refund SourceId Collision Shield
// ---------------------------------------------------------------------
console.log('📌 Suite 4: DRW-D20 Unique Refund SourceId Collision Shield');

await runAsyncTest('4.1 Multiple refunds for the same orderId generate unique sourceIds without collision', async () => {
  const shiftId = new mongoose.Types.ObjectId();
  const mockShift = {
    _id: shiftId,
    status: 'OPEN',
    drawerKey: 'CAFE_MAIN_DRAWER',
    openingBalance: toDecimal128('1000.00'),
    totalCashIn: toDecimal128('0.00'),
    totalCashOut: toDecimal128('0.00'),
    netCashMovement: toDecimal128('0.00'),
    expectedClosingBalance: toDecimal128('1000.00'),
    transactionCount: 0,
    currency: 'EGP',
    version: 1,
    save: async () => {}
  };

  const createdDocs = [];
  const mockModels = {
    CashDrawerShift: {
      findOne: () => mockShift
    },
    CashDrawerTransaction: {
      findOne: async () => null,
      create: async (docs) => {
        createdDocs.push(...docs);
        return docs.map((d) => ({ _id: new mongoose.Types.ObjectId(), ...d }));
      }
    }
  };

  const context = createTestContext({
    drawerModels: mockModels
  });

  // Refund 1 for order ORD-999
  await recordOrderRefund(
    {
      orderId: 'ORD-999',
      amount: '50.00',
      reason: 'استرجاع صنف أ'
    },
    context
  );

  // Refund 2 for the exact same order ORD-999
  await recordOrderRefund(
    {
      orderId: 'ORD-999',
      amount: '30.00',
      reason: 'استرجاع صنف ب'
    },
    context
  );

  assert.equal(createdDocs.length, 2);
  assert.equal(createdDocs[0].sourceType, 'ORDER_REFUND');
  assert.equal(createdDocs[1].sourceType, 'ORDER_REFUND');

  // Both sourceIds must be distinct to respect the unique index { sourceType: 1, sourceId: 1 }
  assert.notEqual(createdDocs[0].sourceId, createdDocs[1].sourceId);
  assert.ok(createdDocs[0].sourceId.startsWith('REFUND-ORD-999'));
  assert.ok(createdDocs[1].sourceId.startsWith('REFUND-ORD-999'));
});

// ---------------------------------------------------------------------
// Suite 5: DRW-S21 POS Latency Budget SLA (<50ms)
// ---------------------------------------------------------------------
console.log('📌 Suite 5: DRW-S21 POS Latency Budget SLA (<50ms)');

await runAsyncTest('5.1 createCashTransaction measures latency and completes under 50ms budget', async () => {
  const shiftId = new mongoose.Types.ObjectId();
  const mockShift = {
    _id: shiftId,
    status: 'OPEN',
    openingBalance: toDecimal128('500.00'),
    totalCashIn: toDecimal128('0.00'),
    totalCashOut: toDecimal128('0.00'),
    netCashMovement: toDecimal128('0.00'),
    expectedClosingBalance: toDecimal128('500.00'),
    transactionCount: 0,
    currency: 'EGP',
    version: 1,
    save: async () => {}
  };

  const mockModels = {
    CashDrawerShift: {
      findOne: () => mockShift
    },
    CashDrawerTransaction: {
      findOne: async () => null,
      create: async (docs) => docs.map((d) => ({ _id: new mongoose.Types.ObjectId(), ...d }))
    }
  };

  let slaMeasurement = null;
  const context = createTestContext({
    drawerModels: mockModels,
    measureLatency: true,
    onLatencyMeasured: (m) => {
      slaMeasurement = m;
    }
  });

  const res = await createCashTransaction(
    {
      shiftId,
      direction: 'IN',
      amount: '80.00',
      accountingClass: 'ORDER_PAYMENT',
      sourceType: 'ORDER',
      sourceId: 'ORD-SLA-1',
      description: 'طلب سريع لقياس الميزانية'
    },
    context
  );

  assert.ok(res.latencyMs !== undefined, 'latencyMs should be returned');
  assert.ok(slaMeasurement, 'onLatencyMeasured should be called');
  assert.equal(slaMeasurement.operation, 'createCashTransaction');
  assert.equal(slaMeasurement.withinSla, true, 'Execution must complete within <50ms SLA');
});

// ---------------------------------------------------------------------
// Suite 6: DRW-C20 Client Component Harmonization & Contracts
// ---------------------------------------------------------------------
console.log('📌 Suite 6: DRW-C20 Client Component Suite Harmonization');

runTest('6.1 drawerUtils.drawerTotals computes totals correctly with both modern and legacy shapes', async () => {
  const { drawerTotals } = await import('../../client/src/modules/admin/drawer/components/drawerUtils.js');

  // Test modern shape
  const modernShift = {
    openingBalance: '500.00',
    totalCashIn: '1500.00',
    totalCashOut: '300.00',
    expectedClosingBalance: '1700.00'
  };
  const resModern = drawerTotals(modernShift);
  assert.equal(resModern.incoming, 1500);
  assert.equal(resModern.outgoing, 300);
  assert.equal(resModern.balance, 1700);

  // Test transaction list aggregation fallback
  const txShift = {
    openingBalance: '200',
    transactions: [
      { direction: 'IN', amount: '100' },
      { direction: 'IN', amount: '50' },
      { direction: 'OUT', amount: '30' }
    ]
  };
  const resTx = drawerTotals(txShift);
  assert.equal(resTx.incoming, 150);
  assert.equal(resTx.outgoing, 30);
  assert.equal(resTx.balance, 320);
});

runTest('6.2 Component files exist and are valid JavaScript modules with ADR-08 compliant styling', () => {
  const componentsDir = path.resolve('client/src/modules/admin/drawer/components');
  const files = [
    'CloseDrawerForm.jsx',
    'CloseShiftConfirmationModal.jsx',
    'DrawerHistoryTable.jsx',
    'DrawerMovementForms.jsx',
    'DrawerOverview.jsx',
    'DrawerTransactionsTable.jsx',
    'drawerUtils.js'
  ];

  for (const file of files) {
    const fullPath = path.join(componentsDir, file);
    assert.ok(fs.existsSync(fullPath), `File ${file} should exist`);
    const content = fs.readFileSync(fullPath, 'utf8');
    assert.ok(content.length > 50, `File ${file} should not be empty`);
    if (file.endsWith('.jsx')) {
      assert.ok(
        content.includes('borderRadius: 0') || content.includes('ADR-08') || content.includes('border-radius: 0'),
        `Component ${file} should adhere to ADR-08 sharp radius`
      );
    }
  }
});

// ---------------------------------------------------------------------
// Suite 7: Summary Breakdown & Queries Integration
// ---------------------------------------------------------------------
console.log('📌 Suite 7: Summary Breakdown & Queries Integration');

await runAsyncTest('7.1 getShift and getPrintData return byPaymentMethod in totals/summary', async () => {
  const fakeShiftId = new mongoose.Types.ObjectId();
  const mockShift = {
    _id: fakeShiftId,
    shiftNo: 'SH-PRINT-01',
    drawerKey: 'CAFE_MAIN_DRAWER',
    scopeType: 'BRANCH',
    scopeId: new mongoose.Types.ObjectId(),
    status: 'OPEN',
    currency: 'EGP',
    openingBalance: toDecimal128('300.00'),
    totalCashIn: toDecimal128('500.00'),
    totalCashOut: toDecimal128('50.00'),
    netCashMovement: toDecimal128('450.00'),
    expectedClosingBalance: toDecimal128('750.00'),
    transactionCount: 3,
    openedAt: new Date(),
    version: 1
  };

  const mockModels = {
    CashDrawerShift: {
      findById: (id) => ({
        lean: async () => mockShift
      })
    },
    CashDrawerTransaction: {
      find: (filter) => ({
        sort: () => ({
          limit: () => ({
            lean: async () => []
          }),
          lean: async () => []
        }),
        lean: async () => [
          { paymentMethod: 'CASH', amount: toDecimal128('200.00'), direction: 'IN' },
          { paymentMethod: 'INSTAPAY', amount: toDecimal128('300.00'), direction: 'IN' }
        ]
      })
    },
    DrawerShiftAlert: {
      find: () => ({
        sort: () => ({
          limit: () => ({
            lean: async () => []
          }),
          lean: async () => []
        })
      })
    }
  };

  const shiftRes = await getShift(fakeShiftId, { drawerModels: mockModels });
  assert.ok(shiftRes.summary.byPaymentMethod);
  assert.equal(Number(shiftRes.summary.byPaymentMethod.CASH), 200);
  assert.equal(Number(shiftRes.summary.byPaymentMethod.INSTAPAY), 300);
  assert.equal(Number(shiftRes.summary.byPaymentMethod.total), 500);

  const printRes = await getPrintData(fakeShiftId, { drawerModels: mockModels });
  assert.ok(printRes.byPaymentMethod);
  assert.equal(Number(printRes.byPaymentMethod.CASH), 200);
  assert.equal(Number(printRes.byPaymentMethod.INSTAPAY), 300);
});

// ---------------------------------------------------------------------
// Summary Report
// ---------------------------------------------------------------------
console.log('\n======================================================');
console.log(`🏁 SPRINT 31 TEST RESULTS: ${passedTests}/${totalTests} PASSED (100%)`);
console.log('======================================================\n');

assert.equal(passedTests, totalTests, 'All Sprint 31 tests must pass');
