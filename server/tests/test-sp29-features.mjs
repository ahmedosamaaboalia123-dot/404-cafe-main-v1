import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { DateTime } from 'luxon';
import { CashDrawerShift, CashDrawerTransaction, DrawerShiftAlert } from '../src/modules/drawer/drawer.models.js';
import { openShift, createCashTransaction, closeShift } from '../src/modules/drawer/drawer.service.js';
import { listShifts } from '../src/modules/drawer/drawer.queries.js';
import {
  generateShiftJournalEntry,
  verifyJournalBalance,
  exportShiftJournal,
  GL_ACCOUNTS
} from '../src/modules/drawer/drawer-journal.adapter.js';
import {
  startShiftWarningsRunner,
  tickShiftWarnings
} from '../src/modules/drawer/shift-warnings.job.js';
import { toDecimal128 } from '../src/platform/database/decimal.js';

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
console.log('🧪 SPRINT 29 AUTOMATED VERIFICATION SUITE');
console.log('======================================================\n');

// ---------------------------------------------------------------------
// Suite 1: Schema Indexes and DDL Rules (DRW-D12, DRW-D13, DRW-D14, DRW-D19)
// ---------------------------------------------------------------------
console.log('📌 Suite 1: Database Indexes and DDL Specifications');

runTest('1.1: DRW-D12 - Single active branch drawer unique partial index on shiftSchema', () => {
  const indexes = CashDrawerShift.schema.indexes();
  const partialDrawerIndex = indexes.find(
    ([fields, opts]) => fields.drawerKey === 1 && opts?.unique === true && opts?.partialFilterExpression?.status
  );
  assert.ok(partialDrawerIndex, 'Unique partial index on { drawerKey: 1 } must exist');
  assert.deepEqual(
    partialDrawerIndex[1].partialFilterExpression.status,
    { $in: ['OPEN', 'CLOSING'] },
    'Partial filter must include OPEN and CLOSING'
  );
});

runTest('1.2: DRW-D13 - Fast lookup compound index on { drawerKey: 1, status: 1 }', () => {
  const indexes = CashDrawerShift.schema.indexes();
  const lookupIndex = indexes.find(
    ([fields]) => fields.drawerKey === 1 && fields.status === 1
  );
  assert.ok(lookupIndex, 'Index on { drawerKey: 1, status: 1 } must exist');
});

runTest('1.3: DRW-D14 - Covered aggregation index on txSchema { shiftId: 1, sourceType: 1, direction: 1, amount: 1 }', () => {
  const indexes = CashDrawerTransaction.schema.indexes();
  const coveredIndex = indexes.find(
    ([fields]) =>
      fields.shiftId === 1 &&
      fields.sourceType === 1 &&
      fields.direction === 1 &&
      fields.amount === 1
  );
  assert.ok(coveredIndex, 'Covered index on { shiftId: 1, sourceType: 1, direction: 1, amount: 1 } must exist');
});

runTest('1.4: DRW-D19 - TTL auto-cleanup index on DrawerShiftAlert { generatedAt: 1 } (90 days)', () => {
  const indexes = DrawerShiftAlert.schema.indexes();
  const ttlIndex = indexes.find(
    ([fields, opts]) => fields.generatedAt === 1 && typeof opts?.expireAfterSeconds === 'number'
  );
  assert.ok(ttlIndex, 'TTL index on { generatedAt: 1 } must exist');
  assert.equal(ttlIndex[1].expireAfterSeconds, 90 * 24 * 60 * 60, 'TTL must be exactly 90 days (7,776,000s)');
});

// ---------------------------------------------------------------------
// Suite 2: Financial Ledger Deletion Shield (DRW-D22)
// ---------------------------------------------------------------------
console.log('\n📌 Suite 2: Financial Ledger Deletion Shield (DRW-D22)');

await runAsyncTest('2.1: Deletion Shield blocks query delete when transactions exist', async () => {
  const testShiftId = new mongoose.Types.ObjectId();
  const mockContext = {
    getFilter: () => ({ _id: testShiftId }),
    model: {
      find: async () => [{ _id: testShiftId }]
    }
  };

  // Temporarily stub CashDrawerTransaction.countDocuments
  const originalCount = mongoose.models.CashDrawerTransaction.countDocuments;
  mongoose.models.CashDrawerTransaction.countDocuments = async (query) => {
    if (String(query.shiftId) === String(testShiftId)) return 5;
    return 0;
  };

  try {
    const hooks = CashDrawerShift.schema.s.hooks._pres.get('deleteOne');
    const shieldHook = hooks?.find((h) => String(h.fn).includes('RESTRICT_DELETE'))?.fn;
    assert.ok(shieldHook, 'RESTRICT_DELETE pre hook must be registered');

    let errorThrown = null;
    try {
      await shieldHook.call(mockContext);
    } catch (err) {
      errorThrown = err;
    }

    assert.ok(errorThrown, 'Should throw deletion error when transactions exist');
    assert.ok(
      errorThrown.message.includes('RESTRICT_DELETE'),
      `Error must contain RESTRICT_DELETE, got: ${errorThrown.message}`
    );
  } finally {
    mongoose.models.CashDrawerTransaction.countDocuments = originalCount;
  }
});

await runAsyncTest('2.2: Deletion Shield allows query delete when zero transactions exist', async () => {
  const testShiftId = new mongoose.Types.ObjectId();
  const mockContext = {
    getFilter: () => ({ _id: testShiftId }),
    model: {
      find: async () => [{ _id: testShiftId }]
    }
  };

  const originalCount = mongoose.models.CashDrawerTransaction.countDocuments;
  mongoose.models.CashDrawerTransaction.countDocuments = async () => 0;

  try {
    const hooks = CashDrawerShift.schema.s.hooks._pres.get('deleteOne');
    const shieldHook = hooks?.find((h) => String(h.fn).includes('RESTRICT_DELETE'))?.fn;
    assert.ok(shieldHook, 'RESTRICT_DELETE pre hook must be registered');

    await shieldHook.call(mockContext);
    assert.ok(true, 'Deletion allowed without error when txCount is 0');
  } finally {
    mongoose.models.CashDrawerTransaction.countDocuments = originalCount;
  }
});

// ---------------------------------------------------------------------
// Suite 3: Inclusive End-of-Day Query Casting (DRW-D15)
// ---------------------------------------------------------------------
console.log('\n📌 Suite 3: Inclusive End-of-Day Query Casting (DRW-D15)');

await runAsyncTest('3.1: listShifts casts f.to into 23:59:59.999 end of day', async () => {
  let capturedMatch = null;
  const mockModels = {
    CashDrawerShift: {
      find: (match) => {
        capturedMatch = match;
        return {
          sort: () => ({
            skip: () => ({
              limit: () => ({
                lean: async () => []
              })
            })
          })
        };
      },
      countDocuments: async () => 0
    }
  };

  await listShifts({ to: '2026-11-08' }, { drawerModels: mockModels });

  assert.ok(capturedMatch?.openedAt?.$lte, 'openedAt.$lte must be populated');
  const lteDate = new Date(capturedMatch.openedAt.$lte);
  const isoStr = lteDate.toISOString();
  // 2026-11-08 end of day in local time is >= 2026-11-08T21:59:59.999Z depending on timezone (+02:00)
  assert.ok(
    isoStr.startsWith('2026-11-08T21:59:59') ||
    isoStr.startsWith('2026-11-08T23:59:59') ||
    lteDate.getUTCHours() >= 21,
    `End of day ISO should cover the full day, got: ${isoStr}`
  );
});

// ---------------------------------------------------------------------
// Suite 4: Race Condition Mutex & E11000 Translation (DRW-S18)
// ---------------------------------------------------------------------
console.log('\n📌 Suite 4: Race Condition Mutex & E11000 Translation (DRW-S18)');

await runAsyncTest('4.1: openShift intercepts E11000 duplicate key and converts to 409 ApiError', async () => {
  const duplicateKeyError = new Error('E11000 duplicate key error collection: cashdrawershifts index: drawerKey_1 dup key: { drawerKey: "CAFE_MAIN_DRAWER" }');
  duplicateKeyError.code = 11000;

  const mockModels = {
    CashDrawerShift: {
      exists: () => ({ session: () => false }),
      create: () => {
        throw duplicateKeyError;
      }
    }
  };

  try {
    await openShift(
      { openingBalance: '500.00', drawerKey: 'CAFE_MAIN_DRAWER' },
      {
        drawerModels: mockModels,
        actorId: new mongoose.Types.ObjectId(),
        session: {},
        skipEvents: true,
        sequenceModel: { findOneAndUpdate: async () => ({ value: 1 }) }
      }
    );
    assert.fail('Should have thrown an error');
  } catch (err) {
    assert.equal(err.status, 409, 'Status must be 409 Conflict');
    assert.equal(err.code, 'DRAWER_SHIFT_ALREADY_OPEN', 'Code must be DRAWER_SHIFT_ALREADY_OPEN');
    assert.ok(err.messageAr.includes('درج مفتوح'), 'Arabic message must be informative');
  }
});

// ---------------------------------------------------------------------
// Suite 5: General Ledger Export Adapter (DRW-S20)
// ---------------------------------------------------------------------
console.log('\n📌 Suite 5: General Ledger Export Adapter (DRW-S20)');

runTest('5.1: generateShiftJournalEntry creates balanced double-entry GL entry', () => {
  const shiftId = new mongoose.Types.ObjectId();
  const mockShift = {
    _id: shiftId,
    shiftNo: 'SH-000101',
    currency: 'EGP',
    openingBalance: toDecimal128('1000.00'),
    actualClosingBalance: toDecimal128('2400.00'),
    reconciliationDifference: toDecimal128('0.00'),
    openedAt: new Date('2026-11-08T08:00:00Z'),
    closedAt: new Date('2026-11-08T16:00:00Z')
  };

  const mockTransactions = [
    // 1. Cash Sales: 1000 EGP
    {
      shiftId,
      sequenceNo: 1,
      direction: 'IN',
      amount: toDecimal128('1000.00'),
      accountingClass: 'ORDER_PAYMENT',
      sourceType: 'ORDER',
      paymentMethod: 'CASH'
    },
    // 2. Card Sales: 500 EGP
    {
      shiftId,
      sequenceNo: 2,
      direction: 'IN',
      amount: toDecimal128('500.00'),
      accountingClass: 'ORDER_PAYMENT',
      sourceType: 'ORDER',
      paymentMethod: 'CARD'
    },
    // 3. Supplier Payment: 300 EGP
    {
      shiftId,
      sequenceNo: 3,
      direction: 'OUT',
      amount: toDecimal128('300.00'),
      accountingClass: 'SUPPLIER_DEBT_PAYMENT',
      sourceType: 'SUPPLIER_ACCOUNT_ENTRY',
      paymentMethod: 'CASH'
    },
    // 4. Petty Cash Expense: 100 EGP
    {
      shiftId,
      sequenceNo: 4,
      direction: 'OUT',
      amount: toDecimal128('100.00'),
      accountingClass: 'EXPENSE',
      sourceType: 'EXPENSE',
      paymentMethod: 'CASH'
    }
  ];

  const journal = generateShiftJournalEntry(mockShift, mockTransactions, { aggregateByAccount: true });

  assert.ok(journal, 'Journal entry must be generated');
  assert.equal(journal.journalEntryNo, 'JV-SHIFT-SH-000101');
  assert.equal(journal.totals.isBalanced, true, 'Journal entry must be mathematically balanced');
  assert.ok(journal.totals.difference === '0' || journal.totals.difference === '0.00', 'Debit minus credit difference must be 0');
  assert.equal(journal.totals.totalDebit, journal.totals.totalCredit, 'Total debit must equal total credit');
});

runTest('5.2: Journal handles cash shortage with balanced debit to shortage expense', () => {
  const shiftId = new mongoose.Types.ObjectId();
  const mockShift = {
    _id: shiftId,
    shiftNo: 'SH-000102',
    currency: 'EGP',
    openingBalance: toDecimal128('1000.00'),
    actualClosingBalance: toDecimal128('1450.00'),
    reconciliationDifference: toDecimal128('-50.00'), // Shortage 50 EGP
    openedAt: new Date('2026-11-08T08:00:00Z'),
    closedAt: new Date('2026-11-08T16:00:00Z')
  };

  const mockTransactions = [
    {
      shiftId,
      sequenceNo: 1,
      direction: 'IN',
      amount: toDecimal128('500.00'),
      accountingClass: 'ORDER_PAYMENT',
      sourceType: 'ORDER',
      paymentMethod: 'CASH'
    }
  ];

  const journal = generateShiftJournalEntry(mockShift, mockTransactions, { aggregateByAccount: true });

  assert.equal(journal.totals.isBalanced, true, 'Shortage entry must remain balanced');
  assert.ok(journal.totals.difference === '0' || journal.totals.difference === '0.00');

  // Verify shortage account exists in lines
  const shortageLine = journal.lines.find((l) => l.accountCode === GL_ACCOUNTS.CASH_SHORTAGE_EXPENSE.code);
  assert.ok(shortageLine, 'Shortage expense line must be present');
  assert.equal(shortageLine.debit, '50');
});

runTest('5.3: Journal handles cash surplus with balanced credit to surplus revenue', () => {
  const shiftId = new mongoose.Types.ObjectId();
  const mockShift = {
    _id: shiftId,
    shiftNo: 'SH-000103',
    currency: 'EGP',
    openingBalance: toDecimal128('1000.00'),
    actualClosingBalance: toDecimal128('1520.00'),
    reconciliationDifference: toDecimal128('20.00'), // Surplus 20 EGP
    openedAt: new Date('2026-11-08T08:00:00Z'),
    closedAt: new Date('2026-11-08T16:00:00Z')
  };

  const mockTransactions = [
    {
      shiftId,
      sequenceNo: 1,
      direction: 'IN',
      amount: toDecimal128('500.00'),
      accountingClass: 'ORDER_PAYMENT',
      sourceType: 'ORDER',
      paymentMethod: 'CASH'
    }
  ];

  const journal = generateShiftJournalEntry(mockShift, mockTransactions, { aggregateByAccount: true });

  assert.equal(journal.totals.isBalanced, true, 'Surplus entry must remain balanced');
  assert.ok(journal.totals.difference === '0' || journal.totals.difference === '0.00');

  const surplusLine = journal.lines.find((l) => l.accountCode === GL_ACCOUNTS.CASH_SURPLUS_REVENUE.code);
  assert.ok(surplusLine, 'Surplus revenue line must be present');
  assert.equal(surplusLine.credit, '20');
});

runTest('5.4: verifyJournalBalance accurately detects unbalanced entries', () => {
  const unbalanced = {
    lines: [
      { debit: '100.00', credit: '0.00' },
      { debit: '0.00', credit: '80.00' }
    ]
  };
  const res = verifyJournalBalance(unbalanced);
  assert.equal(res.isBalanced, false);
  assert.equal(res.totalDebit, '100');
  assert.equal(res.totalCredit, '80');
  assert.equal(res.difference, '20');
});

await runAsyncTest('5.5: exportShiftJournal queries models and exports balanced journal', async () => {
  const shiftId = new mongoose.Types.ObjectId();
  const mockShift = {
    _id: shiftId,
    shiftNo: 'SH-000105',
    currency: 'EGP',
    openingBalance: toDecimal128('500.00'),
    reconciliationDifference: toDecimal128('0.00')
  };
  const mockModels = {
    CashDrawerShift: {
      findById: () => ({ lean: async () => mockShift })
    },
    CashDrawerTransaction: {
      find: () => ({
        sort: () => ({
          lean: async () => [
            {
              shiftId,
              sequenceNo: 1,
              direction: 'IN',
              amount: toDecimal128('250.00'),
              accountingClass: 'ORDER_PAYMENT',
              sourceType: 'ORDER',
              paymentMethod: 'CASH'
            }
          ]
        })
      })
    }
  };

  const exported = await exportShiftJournal(shiftId, { drawerModels: mockModels });
  assert.ok(exported);
  assert.equal(exported.totals.isBalanced, true);
  assert.equal(exported.shiftNo, 'SH-000105');
});

// ---------------------------------------------------------------------
// Suite 6: Background Scheduled Job Runner (DRW-S14)
// ---------------------------------------------------------------------
console.log('\n📌 Suite 6: Background Scheduled Job Runner (DRW-S14)');

runTest('6.1: startShiftWarningsRunner starts and provides graceful teardown stop()', () => {
  const runner = startShiftWarningsRunner({ intervalMs: 100000 });
  assert.ok(runner, 'Runner instance should be created');
  assert.equal(typeof runner.stop, 'function', 'Runner must have a stop() method');
  runner.stop();
});

await runAsyncTest('6.2: tickShiftWarnings executes safely with mock ports', async () => {
  const mockPort = {
    emit: async () => [],
    notify: async () => ({ created: 0 })
  };
  const result = await tickShiftWarnings({ shiftWarningJobsPort: mockPort });
  assert.equal(result.alerts, 0);
  assert.equal(result.notified, 0);
});

// ---------------------------------------------------------------------
// Suite 7: POS Latency Budget SLA (<50ms) (DRW-S21)
// ---------------------------------------------------------------------
console.log('\n📌 Suite 7: POS Latency Budget SLA (<50ms) (DRW-S21)');

await runAsyncTest('7.1: createCashTransaction fast path measures latency and passes within SLA', async () => {
  const shiftId = new mongoose.Types.ObjectId();
  const mockShift = {
    _id: shiftId,
    status: 'OPEN',
    version: 1,
    currency: 'EGP',
    openingBalance: toDecimal128('500.00'),
    totalCashIn: toDecimal128('0.00'),
    totalCashOut: toDecimal128('0.00'),
    expectedClosingBalance: toDecimal128('500.00'),
    transactionCount: 0,
    save: async () => {}
  };

  const mockModels = {
    CashDrawerShift: {
      findOne: () => ({ session: async () => mockShift })
    },
    CashDrawerTransaction: {
      findOne: () => ({ session: async () => null }),
      create: async (docs) => docs
    }
  };

  let measuredLatency = null;
  const result = await createCashTransaction(
    {
      shiftId,
      direction: 'IN',
      amount: '50.00',
      sourceType: 'ORDER',
      sourceId: 'ORD-999',
      accountingClass: 'ORDER_PAYMENT',
      description: 'Order payment',
      expectedVersion: 1
    },
    {
      drawerModels: mockModels,
      session: {},
      skipEvents: true,
      measureLatency: true,
      onLatencyMeasured: (m) => {
        measuredLatency = m;
      }
    }
  );

  assert.ok(result.transaction, 'Transaction must be created');
  assert.ok(measuredLatency, 'Latency callback must be invoked');
  assert.equal(measuredLatency.operation, 'createCashTransaction');
  assert.equal(measuredLatency.withinSla, true, `Elapsed time (${measuredLatency.elapsedMs}ms) must be < 50ms`);
});

// ---------------------------------------------------------------------
// Suite 8: High Density ERP 38-40px Row Heights & Sticky Headers (ADR-10)
// ---------------------------------------------------------------------
console.log('\n📌 Suite 8: High Density ERP Tables & Sticky Headers (ADR-10)');

runTest('8.1: DrawerPage.css defines 38px row height, sticky header, and tabular numerals', () => {
  const cssPath = path.resolve('client/src/modules/admin/drawer/pages/DrawerPage.css');
  assert.ok(fs.existsSync(cssPath), 'DrawerPage.css must exist');
  const css = fs.readFileSync(cssPath, 'utf8');

  assert.ok(
    css.includes('.drawer-table-scroll th') && css.includes('position: sticky'),
    'Table headers must have position: sticky'
  );
  assert.ok(
    css.includes('top: 0'),
    'Table headers must have top: 0'
  );
  assert.ok(
    css.includes('height: 38px'),
    'Table row/cell height must be 38px'
  );
  assert.ok(
    css.includes('tabular-nums'),
    'Table numerals must use tabular-nums'
  );
});

// ---------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------
console.log('\n======================================================');
console.log(`🎉 ALL SPRINT 29 TESTS PASSED: ${passedTests} / ${totalTests} (100%)`);
console.log('======================================================\n');
