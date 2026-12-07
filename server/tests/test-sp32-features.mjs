import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { toDecimal128 } from '../src/platform/database/decimal.js';
import { movementBody } from '../src/modules/drawer/drawer.validation.js';
import {
  assertBranchIsolation,
  createManualMovement,
  transactionDto
} from '../src/modules/drawer/drawer.service.js';
import {
  publicPaymentSchema,
  publicRefundSchema,
  publicSourceTxSchema,
  validatePublicPort,
  recordOrderPayment,
  recordOrderRefund,
  getCurrentActiveShift
} from '../src/modules/drawer/drawer.public-service.js';
import { DrawerModule } from '../src/modules/drawer/drawer.module.js';
import {
  createMockShift,
  createMockDrawerPorts
} from '../src/modules/drawer/drawer-mock.factory.js';
import { CashDrawerTransaction } from '../src/modules/drawer/drawer.models.js';

test('=== SP-32 Feature Suite: Security, Governance, Hermetic Mocks & DI Container ===', async (t) => {
  const actorId = new mongoose.Types.ObjectId();
  const orderId = new mongoose.Types.ObjectId();

  await t.test('1. DRW-C04 & DRW-D05: Movement Reason Preservation & DTO Mapping', async () => {
    // 1.1 Zod validation preserves non-empty reason
    const validWithReason = movementBody.parse({
      amount: '75.50',
      description: 'شراء أدوات نظافة للمحل',
      reason: '  شراء أدوات نظافة للمحل  ',
      accountingClass: 'SUPPLIES',
      paymentMethod: 'CASH',
      expectedVersion: 1
    });
    assert.equal(validWithReason.reason, 'شراء أدوات نظافة للمحل');
    assert.equal(validWithReason.accountingClass, 'SUPPLIES');

    // 1.2 Zod validation transforms empty/whitespace string to null
    const validEmptyReason = movementBody.parse({
      amount: '50.00',
      description: 'سحب نقدي عام',
      reason: '   ',
      paymentMethod: 'CASH',
      expectedVersion: 1
    });
    assert.equal(validEmptyReason.reason, null);

    // 1.3 DTO maps reason accurately
    const rawTx = {
      _id: new mongoose.Types.ObjectId(),
      shiftId: new mongoose.Types.ObjectId(),
      direction: 'OUT',
      amount: toDecimal128('75.50'),
      paymentMethod: 'CASH',
      balanceAfter: toDecimal128('424.50'),
      reason: 'شراء أدوات نظافة للمحل',
      accountingClass: 'SUPPLIES',
      description: 'شراء أدوات نظافة للمحل',
      sourceType: 'MANUAL',
      recordedAt: new Date(),
      recordedBy: actorId
    };
    const dto = transactionDto(rawTx);
    assert.equal(dto.reason, 'شراء أدوات نظافة للمحل');
    assert.equal(dto.accountingClass, 'SUPPLIES');

    // 1.4 createManualMovement retains reason when writing transaction
    const mockShift = createMockShift({ expectedClosingBalance: '500.00' });
    const mockContext = createMockDrawerPorts({ shift: mockShift });
    mockContext.actorId = actorId;

    const result = await createManualMovement(
      mockShift._id,
      {
        direction: 'OUT',
        amount: '100.00',
        description: 'دفع فاتورة إنترنت طوارئ',
        reason: 'دفع فاتورة إنترنت طوارئ',
        accountingClass: 'UTILITIES',
        paymentMethod: 'CASH',
        expectedVersion: mockShift.version
      },
      mockContext
    );
    assert.equal(result.transaction.reason, 'دفع فاتورة إنترنت طوارئ');
  });

  await t.test('2. DRW-S16: Branch Guard & Multi-Drawer Lockout Port', async () => {
    // 2.1 Default cafe drawer and branch succeed (as object or positional params)
    assert.doesNotThrow(() => {
      assertBranchIsolation({ locationId: 'MAIN_BRANCH', drawerKey: 'CAFE_MAIN_DRAWER' });
    });
    assert.doesNotThrow(() => {
      assertBranchIsolation('MAIN_BRANCH', 'CAFE_MAIN_DRAWER');
    });

    // 2.2 Foreign locationId throws 403 BRANCH_ACCESS_DENIED
    assert.throws(
      () => {
        assertBranchIsolation({ locationId: 'BRANCH_ALEX_02', drawerKey: 'CAFE_MAIN_DRAWER' });
      },
      (err) => err.status === 403 && err.code === 'BRANCH_ACCESS_DENIED'
    );

    // 2.3 Foreign drawerKey throws 403 DRAWER_KEY_ACCESS_DENIED
    assert.throws(
      () => {
        assertBranchIsolation({ locationId: 'MAIN_BRANCH', drawerKey: 'DRAWER_KIOSK_99' });
      },
      (err) => err.status === 403 && err.code === 'DRAWER_KEY_ACCESS_DENIED'
    );

    // 2.4 public port getCurrentActiveShift honors assertBranchIsolation
    await assert.rejects(
      async () => {
        await getCurrentActiveShift({ locationId: 'INVALID_BRANCH' });
      },
      (err) => err.status === 403 && err.code === 'BRANCH_ACCESS_DENIED'
    );
  });

  await t.test('3. DRW-S07: Public Port Payload Zod Validation & Isolation', async () => {
    // 3.1 publicPaymentSchema enforces positive amount and string/ObjectId orderId
    assert.doesNotThrow(() => {
      validatePublicPort(publicPaymentSchema, {
        orderId: String(orderId),
        amount: 150,
        paymentMethod: 'CASH',
        actorId: String(actorId)
      });
    });

    // 3.2 Negative or zero amount fails validation
    assert.throws(
      () => {
        validatePublicPort(publicPaymentSchema, {
          orderId: String(orderId),
          amount: -50,
          paymentMethod: 'CASH'
        });
      },
      (err) => err.status === 400 && err.code === 'INVALID_PUBLIC_PORT_PAYLOAD'
    );

    // 3.3 publicRefundSchema enforces orderId and refund amount
    assert.doesNotThrow(() => {
      validatePublicPort(publicRefundSchema, {
        orderId: String(orderId),
        refundAmount: '45.00',
        paymentMethod: 'CASH',
        reason: 'إلغاء أوردر'
      });
    });

    assert.throws(
      () => {
        validatePublicPort(publicRefundSchema, {
          orderId: '',
          refundAmount: '0'
        });
      },
      (err) => err.status === 400 && err.code === 'INVALID_PUBLIC_PORT_PAYLOAD'
    );

    // 3.4 publicSourceTxSchema validates source cash transaction input
    assert.doesNotThrow(() => {
      validatePublicPort(publicSourceTxSchema, {
        direction: 'IN',
        amount: 200,
        accountingClass: 'SALES_REVENUE',
        description: 'دفعة حساب',
        sourceType: 'ORDER',
        sourceId: 'ORD-123'
      });
    });

    assert.throws(
      () => {
        validatePublicPort(publicSourceTxSchema, {
          direction: 'INVALID',
          amount: 200,
          accountingClass: 'SALES_REVENUE',
          description: 'دفعة',
          sourceType: 'ORDER',
          sourceId: 'ORD-123'
        });
      },
      (err) => err.status === 400 && err.code === 'INVALID_PUBLIC_PORT_PAYLOAD'
    );

    // 3.5 recordOrderPayment rejects invalid payload via public port
    const mockShift = createMockShift();
    const mockContext = createMockDrawerPorts({ shift: mockShift });
    await assert.rejects(
      async () => {
        await recordOrderPayment({ orderId: null, amount: 'not-a-number' }, mockContext);
      },
      (err) => err.status === 400 && err.code === 'INVALID_PUBLIC_PORT_PAYLOAD'
    );
  });

  await t.test('4. DRW-S10: Unified DrawerModule Container DI Structure', () => {
    assert.ok(DrawerModule, 'DrawerModule must be exported');
    assert.ok(Object.isFrozen(DrawerModule), 'DrawerModule must be frozen');
    assert.ok(DrawerModule.router, 'DrawerModule must export router');
    assert.ok(DrawerModule.controller, 'DrawerModule must export controller');
    assert.ok(DrawerModule.service, 'DrawerModule must export public service');
    assert.ok(DrawerModule.internalService, 'DrawerModule must export internal service');
    assert.ok(DrawerModule.models, 'DrawerModule must export models object');
    assert.ok(DrawerModule.models.CashDrawerShift, 'CashDrawerShift model is exported');
    assert.ok(DrawerModule.models.CashDrawerTransaction, 'CashDrawerTransaction model is exported');
    assert.ok(DrawerModule.models.CashDrawerAlert, 'CashDrawerAlert model is exported');
    assert.equal(typeof DrawerModule.service.recordOrderPayment, 'function');
    assert.equal(typeof DrawerModule.service.recordOrderRefund, 'function');
    assert.equal(typeof DrawerModule.internalService.createManualMovement, 'function');
  });

  await t.test('5. DRW-S22: Hermetic Mock Port Factory Functionality', async () => {
    const shift = createMockShift({ openingBalance: '300.00', expectedClosingBalance: '300.00' });
    assert.equal(shift.status, 'OPEN');
    assert.equal(shift.drawerKey, 'CAFE_MAIN_DRAWER');
    assert.equal(shift.locationId, 'MAIN_BRANCH');

    const mockPorts = createMockDrawerPorts({ shift, hasUnsettledOrders: true, hasOccupiedTables: false });
    assert.ok(mockPorts.drawerModels.CashDrawerShift);
    assert.ok(mockPorts.drawerModels.CashDrawerTransaction);
    assert.ok(mockPorts.ordersPort);
    assert.ok(mockPorts.tablesPort);

    const hasUnsettled = await mockPorts.ordersPort.hasUnsettledShiftOrders();
    const hasOccupied = await mockPorts.tablesPort.hasActiveOccupiedTables();
    assert.equal(hasUnsettled, true);
    assert.equal(hasOccupied, false);
  });

  await t.test('6. DRW-D03: CashDrawerTransaction Compound Performance Index', () => {
    const indexes = CashDrawerTransaction.schema.indexes();
    const hasPaymentMethodIndex = indexes.some(([fields]) => {
      return fields.shiftId === 1 && fields.paymentMethod === 1 && fields.recordedAt === -1;
    });
    assert.ok(
      hasPaymentMethodIndex,
      'Index { shiftId: 1, paymentMethod: 1, recordedAt: -1 } must be present on CashDrawerTransaction schema'
    );
  });

  await t.test('7. DRW-06 & DRW-12: Strict PO Exclusions Check', () => {
    // DRW-06: Discrepancy auto-resolution / tolerance limits must NOT be present
    assert.equal(
      typeof DrawerModule.service.resolveDiscrepancyAutomatically,
      'undefined',
      'DRW-06 automated discrepancy resolution must remain strictly excluded'
    );
    assert.equal(
      typeof DrawerModule.internalService.resolveDiscrepancyAutomatically,
      'undefined',
      'DRW-06 automated discrepancy resolution must remain strictly excluded'
    );

    // DRW-12: Cash drawer high balance threshold / push notification alerts must NOT be present
    assert.equal(
      typeof DrawerModule.service.checkDrawerHighBalanceThreshold,
      'undefined',
      'DRW-12 high balance push alert must remain strictly excluded'
    );
    assert.equal(
      typeof DrawerModule.internalService.checkDrawerHighBalanceThreshold,
      'undefined',
      'DRW-12 high balance push alert must remain strictly excluded'
    );
  });

  await t.test('8. DRW-U07: High-Contrast Sharp Reconciliation Status Badges', async () => {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');

    // 8.1 Verify CSS classes exist for matched, shortage, surplus, pending
    const cssPath = path.resolve('client/src/modules/admin/drawer/pages/DrawerPage.css');
    const cssContent = await fs.readFile(cssPath, 'utf8');

    assert.ok(cssContent.includes('.drawer-status.matched'), 'CSS has .drawer-status.matched class');
    assert.ok(cssContent.includes('.drawer-status.shortage'), 'CSS has .drawer-status.shortage class');
    assert.ok(cssContent.includes('.drawer-status.surplus'), 'CSS has .drawer-status.surplus class');
    assert.ok(cssContent.includes('.drawer-status.pending'), 'CSS has .drawer-status.pending class');
    assert.ok(cssContent.includes('border-radius: 0px !important'), 'Enforces ADR-08 sharp 0px border-radius');

    // 8.2 Verify DrawerPage.jsx renders badges for reconciliationStatus
    const jsxPath = path.resolve('client/src/modules/admin/drawer/pages/DrawerPage.jsx');
    const jsxContent = await fs.readFile(jsxPath, 'utf8');
    assert.ok(jsxContent.includes('drawer-status matched'), 'DrawerPage renders matched badge');
    assert.ok(jsxContent.includes('drawer-status shortage'), 'DrawerPage renders shortage badge');
    assert.ok(jsxContent.includes('drawer-status surplus'), 'DrawerPage renders surplus badge');
  });

  await t.test('9. ADR-01: Cross-Module Port Governance & Bounded Isolation', () => {
    // 9.1 DrawerModule provides public service and router for system consumption
    assert.equal(typeof DrawerModule.service.recordOrderPayment, 'function');
    assert.equal(typeof DrawerModule.service.recordOrderRefund, 'function');
    assert.equal(typeof DrawerModule.service.createSourceCashTransaction, 'function');
    assert.equal(typeof DrawerModule.service.getDrawerHealthProbe, 'function');
    assert.equal(typeof DrawerModule.service.hasActiveDrawerSession, 'function');

    // 9.2 Models are encapsulated inside DrawerModule.models
    assert.ok(DrawerModule.models.CashDrawerShift);
    assert.ok(DrawerModule.models.CashDrawerTransaction);
    assert.ok(DrawerModule.models.DrawerShiftAlert);
  });
});
