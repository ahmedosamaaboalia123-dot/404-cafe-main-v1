import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import fs from 'node:fs/promises';
import path from 'node:path';
import { toDecimal128 } from '../src/platform/database/decimal.js';
import {
  buildDrawerKickBuffer,
  tafqeetArabic,
  buildMovementVoucherPayload,
  buildMovementVoucherHtml,
  buildMovementVoucherEscPos,
  ESC_POS_COMMANDS
} from '../src/modules/drawer/drawer-receipt.adapter.js';
import {
  STANDARD_ACCOUNTING_CLASSES,
  movementBody,
  listTransactionsQuery
} from '../src/modules/drawer/drawer.validation.js';
import {
  getMovementPrintData,
  getDrawerScreen,
  listShiftTransactions
} from '../src/modules/drawer/drawer.queries.js';
import { rebuildDrawerShift } from '../src/modules/drawer/drawer-supplier.service.js';
import { calculateDisplayedDifference } from '../../client/src/modules/admin/drawer/adapters/drawer.adapter.js';
import { DrawerModule } from '../src/modules/drawer/drawer.module.js';
import {
  createMockShift,
  createMockDrawerPorts
} from '../src/modules/drawer/drawer-mock.factory.js';

test('=== SP-33 Feature Suite: Thermal Print Slip, ESC/POS Drawer Kick & Cash Isolation ===', async (t) => {
  const actorId = new mongoose.Types.ObjectId();
  const shiftId = new mongoose.Types.ObjectId();
  const txId = new mongoose.Types.ObjectId();

  await t.test('1. DRW-S08 Cross-Module: ESC/POS Drawer Kick Hardware Signal', () => {
    // 1.1 Pin 2 Pulse buffer verification
    const pin2Buffer = buildDrawerKickBuffer(2);
    assert.deepEqual(
      Array.from(pin2Buffer),
      [0x1b, 0x70, 0x00, 0x19, 0xfa],
      'Pin 2 pulse matches standard ESC p 0 25 250 command'
    );

    // 1.2 Pin 5 Pulse buffer verification
    const pin5Buffer = buildDrawerKickBuffer(5);
    assert.deepEqual(
      Array.from(pin5Buffer),
      [0x1b, 0x70, 0x01, 0x19, 0xfa],
      'Pin 5 pulse matches standard ESC p 1 25 250 command'
    );

    // 1.3 Commands catalog has init and cut-feed
    assert.ok(ESC_POS_COMMANDS.INIT);
    assert.ok(ESC_POS_COMMANDS.CUT_FEED);
  });

  await t.test('2. DRW-01: Main Vault vs POS Drawer Scope & Transfer Accounting Classes', () => {
    // 2.1 Verify FLOAT_REFILL is a standard accepted accounting class
    assert.ok(
      STANDARD_ACCOUNTING_CLASSES.includes('FLOAT_REFILL'),
      'FLOAT_REFILL must be in standard classes'
    );

    // 2.2 Verify SAFE_DROP is a standard accepted accounting class
    assert.ok(
      STANDARD_ACCOUNTING_CLASSES.includes('SAFE_DROP'),
      'SAFE_DROP must be in standard classes'
    );

    // 2.3 movementBody accepts SAFE_DROP payout
    const safeDropMove = movementBody.parse({
      amount: '3000.00',
      description: 'توريد سيولة فائضة إلى الخزينة الرئيسية للمدير',
      reason: 'سحب أمان عند امتلاء الدرج',
      accountingClass: 'SAFE_DROP',
      paymentMethod: 'CASH',
      expectedVersion: 1
    });
    assert.equal(safeDropMove.accountingClass, 'SAFE_DROP');

    // 2.4 movementBody accepts FLOAT_REFILL payin
    const refillMove = movementBody.parse({
      amount: '1000.00',
      description: 'تغذية فكة إضافية من الخزينة الرئيسية للدرج',
      reason: 'نقص فكة العشرات والخمسينات',
      accountingClass: 'FLOAT_REFILL',
      paymentMethod: 'CASH',
      expectedVersion: 1
    });
    assert.equal(refillMove.accountingClass, 'FLOAT_REFILL');
  });

  await t.test('3. DRW-08 & DRW-S08: Thermal Receipt Voucher Generation & Tafqeet', () => {
    // 3.1 Tafqeet in Egyptian pounds
    const text1 = tafqeetArabic(75.5);
    assert.ok(text1.includes('خمسة وسبعون'));
    assert.ok(text1.includes('جنيهاً'));
    assert.ok(text1.includes('خمسون'));
    assert.ok(text1.includes('قرشاً'));

    const text2 = tafqeetArabic(1500);
    assert.ok(text2.includes('ألف'));
    assert.ok(text2.includes('خمسمائة'));

    // 3.2 Structured Voucher Payload
    const mockTx = {
      _id: txId,
      shiftId,
      sequenceNo: 5,
      direction: 'OUT',
      amount: toDecimal128('250.00'),
      accountingClass: 'SUPPLIES',
      paymentMethod: 'CASH',
      description: 'شراء أكواب ورقية',
      reason: 'نفاد رصيد الأكواب في البار',
      balanceAfter: toDecimal128('750.00'),
      recordedBy: actorId,
      recordedAt: new Date()
    };
    const mockShift = { _id: shiftId, shiftNo: 'SH-000042' };

    const payload = buildMovementVoucherPayload(mockTx, mockShift, { name: '404 COFFEE' });
    assert.equal(payload.docType, 'MOVEMENT_VOUCHER');
    assert.equal(payload.voucher.voucherNumber, 'VCH-000042-0005');
    assert.equal(payload.voucher.amount, '250');
    assert.ok(payload.signatures.cashier);
    assert.ok(payload.signatures.recipient);

    // 3.3 HTML 80mm printable output
    const html = buildMovementVoucherHtml(payload);
    assert.ok(html.includes('80mm'));
    assert.ok(html.includes('404 COFFEE'));
    assert.ok(html.includes('VCH-000042-0005'));
    assert.ok(html.includes('250'));

    // 3.4 Raw ESC/POS Buffer generation
    const escposBuffer = buildMovementVoucherEscPos(payload, { kickDrawer: true });
    assert.ok(Buffer.isBuffer(escposBuffer));
    assert.ok(escposBuffer.length > 50);
  });

  await t.test('4. DRW-08 (Queries): getMovementPrintData Service Integration', async () => {
    const mockTx = {
      _id: txId,
      shiftId,
      sequenceNo: 3,
      direction: 'IN',
      amount: toDecimal128('500.00'),
      accountingClass: 'FLOAT_REFILL',
      paymentMethod: 'CASH',
      description: 'تغذية نقدية افتتاحية',
      balanceAfter: toDecimal128('1000.00'),
      recordedBy: actorId,
      recordedAt: new Date()
    };
    const mockShift = createMockShift({ _id: shiftId, shiftNo: 'SH-000010' });
    const mockPorts = createMockDrawerPorts({
      shift: mockShift,
      transactions: [mockTx]
    });

    const printResult = await getMovementPrintData(txId, mockPorts);
    assert.equal(printResult.docType, 'MOVEMENT_VOUCHER');
    assert.equal(printResult.voucher.amount, '500');
    assert.ok(printResult.html.includes('500'));
  });

  await t.test('5. DRW-09: Expanded Pagination (up to 100) & Advanced Filters', async () => {
    // 5.1 Zod validation allows limit up to 100
    const parsed100 = listTransactionsQuery.parse({ limit: 100, page: 1 });
    assert.equal(parsed100.limit, 100);

    const parsedFilter = listTransactionsQuery.parse({
      limit: 50,
      direction: 'IN',
      paymentMethod: 'INSTAPAY',
      accountingClass: 'SALES_REVENUE'
    });
    assert.equal(parsedFilter.paymentMethod, 'INSTAPAY');
    assert.equal(parsedFilter.accountingClass, 'SALES_REVENUE');

    // 5.2 Query listShiftTransactions supports limit 100 and accountingClass
    const mockShift = createMockShift({ _id: shiftId });
    const mockPorts = createMockDrawerPorts({ shift: mockShift });
    const res = await listShiftTransactions(shiftId, { limit: 100, accountingClass: 'EXPENSE' }, mockPorts);
    assert.equal(res.pageMeta.limit, 100);
  });

  await t.test('6. DRW-C19: ADR-09 Decimal Integrity (No Float Drift)', () => {
    // 6.1 Test float subtraction that typically drifts in JS: 0.3 - 0.2 = 0.09999999999999998
    const diff = calculateDisplayedDifference('0.3', '0.2');
    assert.equal(diff, '0.10', 'Float drift must be prevented and rounded to exact cents');

    // 6.2 Test exact negative difference
    const diffNeg = calculateDisplayedDifference('100.50', '150.75');
    assert.equal(diffNeg, '-50.25');

    // 6.3 Test empty / null inputs
    assert.equal(calculateDisplayedDifference('', '100'), null);
    assert.equal(calculateDisplayedDifference(null, '100'), null);
  });

  await t.test('7. DRW-D17: Phantom Read Isolation in getDrawerScreen', async () => {
    const shiftDoc = createMockShift({
      expectedClosingBalance: '500.00',
      transactionCount: 2
    });
    // Simulate concurrent transaction committed right after finding shift
    const latestTx = {
      _id: new mongoose.Types.ObjectId(),
      shiftId: shiftDoc._id,
      sequenceNo: 3, // Newer sequence!
      direction: 'IN',
      amount: toDecimal128('200.00'),
      balanceAfter: toDecimal128('700.00'),
      paymentMethod: 'CASH',
      recordedAt: new Date()
    };

    const mockPorts = createMockDrawerPorts({
      shift: shiftDoc,
      transactions: [latestTx]
    });
    mockPorts.role = 'Manager';

    const screenData = await getDrawerScreen(mockPorts);
    assert.equal(
      screenData.summary.balance,
      '700',
      'Summary balance must reflect latest transaction balanceAfter, preventing phantom read'
    );
  });

  await t.test('8. DRW-D21: Sequence Monotonicity & transactionCount Non-Decreasing Guard', async () => {
    const shift = createMockShift({
      transactionCount: 5,
      openingBalance: '500.00'
    });
    const mockModels = {
      CashDrawerTransaction: {
        find: () => ({
          sort: () => ({
            session: async () => [
              { sequenceNo: 1, direction: 'IN', amount: toDecimal128('100.00') },
              { sequenceNo: 2, direction: 'OUT', amount: toDecimal128('50.00') }
            ]
          })
        }),
        bulkWrite: async () => {}
      }
    };

    await rebuildDrawerShift(shift, mockModels, {});
    // Even though rows.length is 2, transactionCount must preserve maximum allocated sequence (5)
    assert.ok(
      shift.transactionCount >= 5,
      `transactionCount (${shift.transactionCount}) must never decrement below existing sequence 5`
    );
  });

  await t.test('9. DRW-U06 & DRW-U13: 80mm Continuous Roll CSS & Voucher Component', async () => {
    const cssPath = path.resolve('client/src/modules/admin/drawer/pages/DrawerPage.css');
    const css = await fs.readFile(cssPath, 'utf8');

    assert.ok(css.includes('.print-sheet__doc'), 'CSS defines .print-sheet__doc');
    assert.ok(css.includes('.print-sheet__table'), 'CSS defines .print-sheet__table');
    assert.ok(css.includes('.print-sheet__num'), 'CSS defines .print-sheet__num');
    assert.ok(css.includes('@media print'), 'CSS has @media print block');
    assert.ok(css.includes('80mm'), 'CSS sets 80mm page size');

    const voucherCompPath = path.resolve(
      'client/src/modules/admin/drawer/components/ThermalMovementVoucher.jsx'
    );
    const voucherExists = await fs.stat(voucherCompPath).then(() => true).catch(() => false);
    assert.ok(voucherExists, 'ThermalMovementVoucher.jsx must exist');
  });

  await t.test('10. DRW-S13: admin:drawer Broadcast Room Verification', async () => {
    const drawerPagePath = path.resolve('client/src/modules/admin/drawer/pages/DrawerPage.jsx');
    const drawerPageCode = await fs.readFile(drawerPagePath, 'utf8');

    assert.ok(
      drawerPageCode.includes('admin:drawer'),
      'DrawerPage must join admin:drawer realtime room'
    );
  });

  await t.test('11. DRW-S10: DrawerModule Exports receiptAdapter', () => {
    assert.ok(DrawerModule.receiptAdapter, 'DrawerModule must export receiptAdapter');
    assert.equal(typeof DrawerModule.receiptAdapter.buildDrawerKickBuffer, 'function');
    assert.equal(typeof DrawerModule.receiptAdapter.buildMovementVoucherPayload, 'function');
    assert.equal(typeof DrawerModule.receiptAdapter.buildMovementVoucherHtml, 'function');
  });

  await t.test('12. DRW-S17: Cash Order Refund Orchestration & Balance Deduction', async () => {
    const shift = createMockShift({ expectedClosingBalance: '1000.00' });
    const mockPorts = createMockDrawerPorts({ shift });
    const refundOrder = new mongoose.Types.ObjectId();

    const refundResult = await DrawerModule.service.recordOrderRefund(
      {
        orderId: refundOrder,
        orderNumber: 'ORD-999',
        amount: '150.00',
        paymentMethod: 'CASH',
        reason: 'إلغاء أوردر مرتجع'
      },
      mockPorts
    );

    assert.equal(refundResult.transaction.direction, 'OUT');
    assert.equal(refundResult.transaction.accountingClass, 'ORDER_REFUND');
    assert.equal(shift.expectedClosingBalance.toString(), '850');
  });

  await t.test('13. DRW-S05: Idempotency Key & Deduplication Invariant', async () => {
    const shift = createMockShift({ expectedClosingBalance: '500.00' });
    const mockPorts = createMockDrawerPorts({ shift });
    const opId = 'OP-IDEMP-TEST-001';

    // First operation
    const firstTx = await DrawerModule.internalService.createCashTransaction(
      {
        shiftId: shift._id,
        direction: 'IN',
        amount: '100.00',
        accountingClass: 'MANUAL',
        description: 'دفعة حساب',
        sourceType: 'TEST',
        sourceId: 'TST-1',
        operationRequestId: opId
      },
      mockPorts
    );

    assert.equal(firstTx.transaction.operationRequestId, opId);
    assert.equal(shift.expectedClosingBalance.toString(), '600');

    // Duplicate operation with same operationRequestId returns existing without modifying balance
    const duplicateTx = await DrawerModule.internalService.createCashTransaction(
      {
        shiftId: shift._id,
        direction: 'IN',
        amount: '100.00',
        accountingClass: 'MANUAL',
        description: 'دفعة حساب مكررة',
        sourceType: 'TEST',
        sourceId: 'TST-1',
        operationRequestId: opId
      },
      mockPorts
    );

    assert.equal(duplicateTx.transaction._id.toString(), firstTx.transaction._id.toString());
    assert.equal(shift.expectedClosingBalance.toString(), '600', 'Balance must not be modified twice');
  });
});
