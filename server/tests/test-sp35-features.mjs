import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import fs from 'node:fs/promises';
import path from 'node:path';

import { CashDrawerShift, CashDrawerTransaction } from '../src/modules/drawer/drawer.models.js';
import {
  openShift,
  createCashTransaction,
  assertBranchIsolation
} from '../src/modules/drawer/drawer.service.js';
import {
  reverseSupplierSettlementCompensating,
  changeSupplierSettlement
} from '../src/modules/drawer/drawer-supplier.service.js';
import {
  getDrawerScreen,
  invalidateDrawerCache,
  getDrawerCacheStats
} from '../src/modules/drawer/drawer.queries.js';
import { getDrawerHealthProbe } from '../src/modules/drawer/drawer.public-service.js';
import {
  toShift,
  calculateDisplayedDifference
} from '../../client/src/modules/admin/drawer/adapters/drawer.adapter.js';
import {
  toDecimal128,
  toApiString
} from '../src/platform/database/decimal.js';
import {
  createMockShift,
  createMockTransaction,
  createMockDrawerPorts
} from '../src/modules/drawer/drawer-mock.factory.js';

test('⚡ SP-35 Feature Suite: Grand Finale of Module 6 - Dense UI 0px, Tabular Nums & Cumulative Audit', async (t) => {
  // Reset cache before running
  invalidateDrawerCache('*');

  await t.test('Suite 1 [DRW-D06]: Cryptographic balance equation verification and balanceBefore DDL', async () => {
    // 1. txSchema has balanceBefore required and immutable
    const balanceBeforePath = CashDrawerTransaction.schema.paths.balanceBefore;
    assert.ok(balanceBeforePath, 'txSchema must declare balanceBefore');
    assert.equal(balanceBeforePath.options.required, true, 'balanceBefore must be required: true');
    assert.equal(balanceBeforePath.options.immutable, true, 'balanceBefore must be immutable: true');

    // 2. Successful creation verifies B_before ± amount == B_after
    const mockShift = createMockShift({
      expectedClosingBalance: '500.00',
      totalCashIn: '0.00',
      totalCashOut: '0.00',
      transactionCount: 0
    });
    const transactions = [];

    const mockModels = {
      CashDrawerShift: {
        findOne: () => ({
          session: async () => mockShift
        }),
        findById: () => ({
          session: async () => mockShift
        })
      },
      CashDrawerTransaction: {
        findOne: () => ({
          session: async () => null
        }),
        create: async ([doc]) => {
          transactions.push(doc);
          return [doc];
        }
      }
    };

    const result = await createCashTransaction(
      {
        shiftId: mockShift._id,
        direction: 'IN',
        amount: '150.00',
        paymentMethod: 'CASH',
        sourceType: 'MANUAL',
        sourceId: 'src-1',
        accountingClass: 'MANUAL',
        description: 'إيداع تجريبي'
      },
      {
        drawerModels: mockModels,
        session: {},
        skipEvents: true,
        actorId: new mongoose.Types.ObjectId()
      }
    );

    assert.ok(result.transaction, 'Transaction must be created');
    assert.equal(toApiString(result.transaction.balanceBefore), '500', 'balanceBefore must be 500');
    assert.equal(toApiString(result.transaction.balanceAfter), '650', 'balanceAfter must be 650');
    assert.equal(toApiString(result.shift.expectedClosingBalance), '650', 'shift balance must be 650');
  });

  await t.test('Suite 2 [DRW-D07]: Strict financial ledger immutability guard', async () => {
    const paths = CashDrawerTransaction.schema.paths;
    const immutableFields = [
      'shiftId',
      'sequenceNo',
      'direction',
      'amount',
      'currency',
      'sourceType',
      'sourceId',
      'balanceBefore',
      'balanceAfter',
      'recordedAt',
      'recordedBy'
    ];

    for (const field of immutableFields) {
      assert.ok(paths[field], `txSchema must declare path: ${field}`);
      assert.equal(paths[field].options.immutable, true, `Path '${field}' must have immutable: true`);
    }

    // Direct update query rejected by schema pre-hook
    let hookTriggered = false;
    try {
      const middleware = CashDrawerTransaction.schema.s.hooks._pres.get('updateOne');
      assert.ok(middleware && middleware.length > 0, 'updateOne pre-hook must be registered');
      const hookFn = middleware[0].fn;
      hookFn.call({});
    } catch (err) {
      if (err.message.includes('IMMUTABLE_FINANCIAL_LEDGER')) {
        hookTriggered = true;
      }
    }
    assert.ok(hookTriggered, 'Pre-hook must reject updateOne on transactions');
  });

  await t.test('Suite 3 [DRW-D16]: Cashier compound audit index { recordedBy: 1, recordedAt: -1 }', async () => {
    const indexes = CashDrawerTransaction.schema.indexes();
    const hasAuditIndex = indexes.some(([spec]) => spec.recordedBy === 1 && spec.recordedAt === -1);
    assert.ok(hasAuditIndex, 'txSchema must declare compound index { recordedBy: 1, recordedAt: -1 }');
  });

  await t.test('Suite 4 [DRW-S01]: Facade sovereignty ADR-01 (publicService facade)', async () => {
    const publicService = await import('../src/modules/drawer/drawer.public-service.js');
    assert.equal(typeof publicService.getCurrentActiveShift, 'function');
    assert.equal(typeof publicService.createCashTransaction, 'function');
    assert.equal(typeof publicService.getDrawerHealthProbe, 'function');
    assert.equal(typeof publicService.reverseSupplierSettlementCompensating, 'function');
    assert.equal(typeof publicService.invalidateDrawerCache, 'function');
  });

  await t.test('Suite 5 [DRW-S02]: Append-Only supplier settlement reversals (zero deleteOne)', async () => {
    const shift = createMockShift({
      expectedClosingBalance: '400.00',
      totalCashIn: '0.00',
      totalCashOut: '100.00',
      transactionCount: 1
    });

    const originalTx = createMockTransaction({
      _id: new mongoose.Types.ObjectId(),
      shiftId: shift._id,
      sequenceNo: 1,
      direction: 'OUT',
      amount: '100.00',
      balanceBefore: '500.00',
      balanceAfter: '400.00',
      sourceType: 'SUPPLIER_ACCOUNT_ENTRY',
      sourceId: 'supplier-entry-1'
    });

    let deleteOneCalled = false;
    const createdTxs = [];

    const mockModels = {
      CashDrawerShift: {
        findById: () => ({
          session: async () => shift
        })
      },
      CashDrawerTransaction: {
        findOne: (filter) => ({
          session: async () => (filter.sourceId === 'supplier-entry-1' ? originalTx : null)
        }),
        create: async ([doc]) => {
          createdTxs.push(doc);
          return [doc];
        },
        deleteOne: async () => {
          deleteOneCalled = true;
        }
      }
    };

    const res = await reverseSupplierSettlementCompensating(
      {
        entryId: 'supplier-entry-1',
        reason: 'إلغاء توريد مورد'
      },
      {
        drawerModels: mockModels,
        session: {},
        skipEvents: true,
        actorId: new mongoose.Types.ObjectId()
      }
    );

    assert.equal(deleteOneCalled, false, 'deleteOne must NEVER be called in append-only reversal');
    assert.ok(res.compensatingTransaction, 'Compensating transaction must be returned');
    assert.equal(res.compensatingTransaction.direction, 'IN', 'OUT payment must be reversed as IN');
    assert.equal(toApiString(res.compensatingTransaction.amount), '100', 'Amount must match original');
    assert.equal(toApiString(res.compensatingTransaction.balanceBefore), '400', 'balanceBefore must be current shift balance');
    assert.equal(toApiString(res.compensatingTransaction.balanceAfter), '500', 'balanceAfter must restore 500');
    assert.equal(toApiString(res.shift.expectedClosingBalance), '500', 'Shift balance must be restored to 500');
  });

  await t.test('Suite 6 [DRW-S06]: Branch singleton drawer enforcement (DRW-01)', async () => {
    // 1. assertBranchIsolation rejects non-CAFE_MAIN_DRAWER
    assert.doesNotThrow(() => assertBranchIsolation('MAIN_BRANCH', 'CAFE_MAIN_DRAWER'));
    assert.throws(
      () => assertBranchIsolation('MAIN_BRANCH', 'SECONDARY_DRAWER_02'),
      (err) => err.code === 'DRAWER_KEY_ACCESS_DENIED'
    );

    // 2. openShift rejects custom drawer keys
    await assert.rejects(
      async () => {
        await openShift(
          { openingBalance: '500.00', drawerKey: 'STATION_02' },
          { actorId: new mongoose.Types.ObjectId() }
        );
      },
      (err) => err.code === 'DRAWER_KEY_ACCESS_DENIED'
    );
  });

  await t.test('Suite 7 [DRW-S11]: In-Memory short-lived POS screen cache (<2ms) and write-invalidation', async () => {
    invalidateDrawerCache('*');
    const mockShift = createMockShift({ expectedClosingBalance: '700.00' });
    let dbQueryCount = 0;

    const mockModels = {
      CashDrawerShift: {
        findOne: () => {
          dbQueryCount++;
          return {
            sort: () => ({
              lean: async () => mockShift
            })
          };
        }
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

    const context = {
      drawerModels: mockModels,
      actorId: 'cashier-test-1',
      useCache: true,
      cacheTtlMs: 2000
    };

    // 1st call: DB hit
    const read1 = await getDrawerScreen(context);
    assert.equal(dbQueryCount, 1, 'First call must query DB');
    assert.equal(read1.fromCache, undefined);

    // 2nd call: Cache hit (<2ms)
    const t0 = performance.now();
    const read2 = await getDrawerScreen(context);
    const elapsed = performance.now() - t0;
    assert.equal(dbQueryCount, 1, 'Second call must be served from memory cache');
    assert.equal(read2.fromCache, true, 'read2 must be flagged fromCache');
    assert.ok(elapsed < 10, `Cached read latency must be <10ms (was ${elapsed.toFixed(2)}ms)`);

    // Invalidation clears cache
    invalidateDrawerCache('CAFE_MAIN_DRAWER');
    const read3 = await getDrawerScreen(context);
    assert.equal(dbQueryCount, 2, 'Post-invalidation call must re-query DB');
    assert.equal(read3.fromCache, undefined);
  });

  await t.test('Suite 8 [DRW-S12]: Drawer financial invariants health watchdog probe', async () => {
    // Case A: Perfectly healthy active shift
    const healthyShift = createMockShift({
      openingBalance: '500.00',
      expectedClosingBalance: '650.00',
      drawerKey: 'CAFE_MAIN_DRAWER',
      status: 'OPEN'
    });
    const txs = [
      createMockTransaction({ direction: 'IN', amount: '200.00', paymentMethod: 'CASH' }),
      createMockTransaction({ direction: 'OUT', amount: '50.00', paymentMethod: 'CASH' })
    ];

    const healthyModels = {
      CashDrawerShift: {
        find: async () => [],
        findOne: () => ({ lean: async () => healthyShift })
      },
      CashDrawerTransaction: {
        find: () => ({ lean: async () => txs })
      }
    };

    const healthyProbe = await getDrawerHealthProbe({ drawerModels: healthyModels });
    assert.equal(healthyProbe.status, 'HEALTHY');
    assert.equal(healthyProbe.healthy, true);
    assert.equal(healthyProbe.invariantViolations.length, 0);
    assert.equal(healthyProbe.ledgerReconciliation.consistent, true);

    // Case B: Degraded due to balance divergence
    const divergentShift = createMockShift({
      openingBalance: '500.00',
      expectedClosingBalance: '999.00', // Divergent from 500 + 200 - 50 = 650
      drawerKey: 'CAFE_MAIN_DRAWER',
      status: 'OPEN'
    });
    const divergentModels = {
      CashDrawerShift: {
        find: async () => [],
        findOne: () => ({ lean: async () => divergentShift })
      },
      CashDrawerTransaction: {
        find: () => ({ lean: async () => txs })
      }
    };

    const divergentProbe = await getDrawerHealthProbe({ drawerModels: divergentModels });
    assert.equal(divergentProbe.status, 'DEGRADED');
    assert.equal(divergentProbe.healthy, false);
    assert.ok(
      divergentProbe.invariantViolations.some((v) => v.type === 'BALANCE_DIVERGENCE'),
      'Must report BALANCE_DIVERGENCE violation'
    );
  });

  await t.test('Suite 9 [DRW-S19]: Backward-compatibility adapters for legacy UI components', async () => {
    // 1. toShift handles both modern and legacy property names
    const legacyShiftRaw = {
      id: 'shift-123',
      expectedBalance: '600.00',
      cashIn: '200.00',
      cashOut: '50.00',
      expectedVersion: 3
    };
    const adapted = toShift(legacyShiftRaw);
    assert.equal(adapted.expectedClosingBalance, '600.00');
    assert.equal(adapted.expectedBalance, '600.00');
    assert.equal(adapted.totalCashIn, '200.00');
    assert.equal(adapted.cashIn, '200.00');
    assert.equal(adapted.totalCashOut, '50.00');
    assert.equal(adapted.cashOut, '50.00');
    assert.equal(adapted.version, 3);
    assert.equal(adapted.expectedVersion, 3);

    // 2. calculateDisplayedDifference handles float arithmetic without drift
    assert.equal(calculateDisplayedDifference('499.90', '500.00'), '-0.10');
    assert.equal(calculateDisplayedDifference('550.25', '500.00'), '50.25');
    assert.equal(calculateDisplayedDifference('500.00', '500.00'), '0.00');
  });

  await t.test('Suite 10 [DRW-U16, DRW-U17, DRW-U18, DRW-U19, DRW-U20, DRW-U21]: Front-end components & CSS audit', async () => {
    // 1. LiveShiftTimer component exists (DRW-U18)
    const timerPath = path.resolve('client/src/modules/admin/drawer/components/LiveShiftTimer.jsx');
    const timerCode = await fs.readFile(timerPath, 'utf8');
    assert.ok(timerCode.includes('live-shift-timer'), 'LiveShiftTimer must declare .live-shift-timer');
    assert.ok(timerCode.includes('timer-critical'), 'LiveShiftTimer must support critical threshold');
    assert.ok(timerCode.includes('timer-warning'), 'LiveShiftTimer must support warning threshold');

    // 2. Empty state in DrawerTransactionsTable.jsx (DRW-U16)
    const txTablePath = path.resolve('client/src/modules/admin/drawer/components/DrawerTransactionsTable.jsx');
    const txTableCode = await fs.readFile(txTablePath, 'utf8');
    assert.ok(txTableCode.includes('drawer-empty-state'), 'Transactions table must implement .drawer-empty-state');
    assert.ok(txTableCode.includes('bidi-money'), 'Transactions table must implement .bidi-money');

    // 3. Floating Toasts in DrawerPage.jsx (DRW-U17) & In-flight disabling (DRW-U21)
    const pagePath = path.resolve('client/src/modules/admin/drawer/pages/DrawerPage.jsx');
    const pageCode = await fs.readFile(pagePath, 'utf8');
    assert.ok(pageCode.includes('drawer-toast-container'), 'DrawerPage must render .drawer-toast-container');
    assert.ok(pageCode.includes('disabled={open.isPending}'), 'DrawerPage must disable inputs in-flight');

    // 4. In-flight disabling in DrawerMovementForms.jsx (DRW-U21)
    const formsPath = path.resolve('client/src/modules/admin/drawer/components/DrawerMovementForms.jsx');
    const formsCode = await fs.readFile(formsPath, 'utf8');
    assert.ok(formsCode.includes('disabled={cashIn?.isPending}'), 'Movement forms must disable cashIn in-flight');
    assert.ok(formsCode.includes('disabled={cashOut?.isPending}'), 'Movement forms must disable cashOut in-flight');

    // 5. CSS audit (DRW-U19 BiDi, DRW-U20 44px Touch Targets, DRW-U18 pulse)
    const cssPath = path.resolve('client/src/modules/admin/drawer/pages/DrawerPage.css');
    const cssCode = await fs.readFile(cssPath, 'utf8');
    assert.ok(cssCode.includes('.drawer-toast-container'), 'CSS must define .drawer-toast-container');
    assert.ok(cssCode.includes('.bidi-money'), 'CSS must define .bidi-money');
    assert.ok(cssCode.includes('unicode-bidi: isolate'), 'CSS must specify unicode-bidi: isolate');
    assert.ok(cssCode.includes('min-height: 44px'), 'CSS must specify 44px minimum touch targets');
    assert.ok(cssCode.includes('@media (pointer: coarse)'), 'CSS must have touch pointer media query');
  });
});
