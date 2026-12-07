import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { toApiString, toDecimal128 } from '../src/platform/database/decimal.js';
import {
  openShift,
  createCashTransaction,
  closeShift
} from '../src/modules/drawer/drawer.service.js';
import {
  listShiftTransactions,
  listShifts
} from '../src/modules/drawer/drawer.queries.js';
import {
  recordOrderRefund,
  createBatchSourceCashTransactions,
  getDrawerHealthProbe,
  getDailyDrawerMetricsForDashboard,
  getDrawerReportSummary,
  countSupplierDrawerTransactions
} from '../src/modules/drawer/drawer.public-service.js';
import {
  listTransactionsQuery,
  movementBody
} from '../src/modules/drawer/drawer.validation.js';

const id = () => new mongoose.Types.ObjectId();
const chain = (v) => ({
  session: async () => v,
  sort: () => chain(v),
  skip: () => chain(v),
  limit: () => chain(v),
  lean: async () => v,
  select: () => chain(v)
});

function shiftFixture() {
  const s = {
    _id: id(),
    shiftNo: 'SH-000001',
    drawerKey: 'CAFE_MAIN_DRAWER',
    scopeType: 'BRANCH',
    scopeId: id(),
    status: 'OPEN',
    currency: 'EGP',
    openingBalance: toDecimal128('1000'),
    totalCashIn: toDecimal128('0'),
    totalCashOut: toDecimal128('0'),
    netCashMovement: toDecimal128('0'),
    expectedClosingBalance: toDecimal128('1000'),
    transactionCount: 0,
    version: 0,
    save: vi.fn(async () => {
      s.version += 1;
    })
  };
  return s;
}

describe('Cash Drawer v2.3 Comprehensive Verification (Task 16)', () => {
  it('records transactions with paymentMethod, reason, and self-verifying balanceBefore', async () => {
    const s = shiftFixture();
    const rows = [];
    const models = {
      CashDrawerShift: { findOne: () => chain(s) },
      CashDrawerTransaction: {
        findOne: () => chain(null),
        create: async ([v]) => {
          rows.push({ _id: id(), ...v });
          return [rows[0]];
        }
      }
    };

    const result = await createCashTransaction(
      {
        shiftId: s._id,
        direction: 'IN',
        amount: '250',
        paymentMethod: 'CASH',
        reason: 'مبيعات نقدية صالة',
        sourceType: 'ORDER_PAYMENT',
        sourceId: 'ord-101',
        accountingClass: 'SALES_REVENUE',
        description: 'فاتورة كاش',
        expectedVersion: 0
      },
      { session: {}, drawerModels: models, actorId: id(), skipEvents: true }
    );

    expect(toApiString(result.shift.expectedClosingBalance)).toBe('1250');
    expect(toApiString(rows[0].balanceBefore)).toBe('1000');
    expect(toApiString(rows[0].balanceAfter)).toBe('1250');
    expect(rows[0].paymentMethod).toBe('CASH');
    expect(rows[0].reason).toBe('مبيعات نقدية صالة');
  });

  it('handles electronic payment without altering physical cash balance in drawer (DRW-05 / DRW-S15)', async () => {
    const s = shiftFixture();
    const rows = [];
    const models = {
      CashDrawerShift: { findOne: () => chain(s) },
      CashDrawerTransaction: {
        findOne: () => chain(null),
        create: async ([v]) => {
          rows.push({ _id: id(), ...v });
          return [rows[0]];
        }
      }
    };

    const result = await createCashTransaction(
      {
        shiftId: s._id,
        direction: 'IN',
        amount: '500',
        paymentMethod: 'INSTAPAY',
        reason: 'تحصيل إنستاباي إلكتروني',
        sourceType: 'ORDER_PAYMENT',
        sourceId: 'ord-102',
        accountingClass: 'SALES_REVENUE',
        description: 'دفع عبر إنستاباي',
        expectedVersion: 0
      },
      { session: {}, drawerModels: models, actorId: id(), skipEvents: true }
    );

    // Physical cash remains 1000 because payment was electronic
    expect(toApiString(result.shift.expectedClosingBalance)).toBe('1000');
    expect(rows[0].paymentMethod).toBe('INSTAPAY');
    expect(rows[0].sequenceNo).toBe(1);
  });

  it('guarantees idempotency via operationRequestId (DRW-S05)', async () => {
    const s = shiftFixture();
    const existingTx = {
      _id: id(),
      shiftId: s._id,
      sequenceNo: 1,
      direction: 'IN',
      amount: toDecimal128('100'),
      operationRequestId: 'req-unique-999'
    };
    const models = {
      CashDrawerShift: { findOne: () => chain(s) },
      CashDrawerTransaction: {
        findOne: vi.fn(() => chain(existingTx)),
        create: vi.fn()
      }
    };

    const res = await createCashTransaction(
      {
        shiftId: s._id,
        direction: 'IN',
        amount: '100',
        sourceType: 'MANUAL',
        sourceId: 'req-unique-999',
        operationRequestId: 'req-unique-999',
        accountingClass: 'MANUAL',
        description: 'مكرر',
        expectedVersion: 0
      },
      { session: {}, drawerModels: models, operationRequestId: 'req-unique-999', skipEvents: true }
    );

    expect(res.idempotentReplay).toBe(true);
    expect(res.transaction._id).toBe(existingTx._id);
    expect(models.CashDrawerTransaction.create).not.toHaveBeenCalled();
  });

  it('executes Pre-Close Guard SPI and blocks closing when active orders/tables guard fails (DRW-13 / DRW-S04)', async () => {
    const s = shiftFixture();
    const models = {
      CashDrawerShift: { findOne: () => chain(s) },
      CashDrawerTransaction: { find: () => chain([]) }
    };

    const failingGuard = {
      validateCanClose: vi.fn(async () => {
        throw new Error('OPEN_TABLES_EXIST: يوجد 3 طاولات مفتوحة في الصالة');
      })
    };

    await expect(
      closeShift(
        s._id,
        { actualClosingBalance: '1000', expectedVersion: 0 },
        { session: {}, drawerModels: models, shiftCloseGuards: [failingGuard], skipEvents: true }
      )
    ).rejects.toThrow('OPEN_TABLES_EXIST');

    expect(failingGuard.validateCanClose).toHaveBeenCalled();
  });

  it('records order refunds via recordOrderRefund port (DRW-S17)', async () => {
    const s = shiftFixture();
    const rows = [];
    const models = {
      CashDrawerShift: { findOne: () => chain(s) },
      CashDrawerTransaction: {
        findOne: () => chain(null),
        create: async ([v]) => {
          rows.push({ _id: id(), ...v });
          return [rows[0]];
        }
      }
    };

    const res = await recordOrderRefund(
      {
        orderId: 'ord-refund-55',
        orderNumber: 'ORD-55',
        amount: '150',
        paymentMethod: 'CASH',
        reason: 'إلغاء أوردر لطلب العميل'
      },
      { session: {}, drawerModels: models, actorId: id(), skipEvents: true }
    );

    expect(toApiString(res.shift.expectedClosingBalance)).toBe('850');
    expect(rows[0].direction).toBe('OUT');
    expect(rows[0].accountingClass).toBe('ORDER_REFUND');
    expect(rows[0].sourceType).toBe('ORDER_REFUND');
  });

  it('supports batch source transactions for delivery settlements (DRW-S09)', async () => {
    const s = shiftFixture();
    const rows = [];
    const models = {
      CashDrawerShift: { findOne: () => chain(s) },
      CashDrawerTransaction: {
        findOne: () => chain(null),
        create: async ([v]) => {
          rows.push({ _id: id(), ...v });
          return [rows[rows.length - 1]];
        }
      }
    };

    const batch = [
      { direction: 'IN', amount: '200', accountingClass: 'DELIVERY_CASH', description: 'طلب 1', sourceType: 'ORDER', sourceId: '1' },
      { direction: 'IN', amount: '300', accountingClass: 'DELIVERY_CASH', description: 'طلب 2', sourceType: 'ORDER', sourceId: '2' }
    ];

    const results = await createBatchSourceCashTransactions(batch, {
      session: {},
      drawerModels: models,
      actorId: id(),
      skipEvents: true
    });

    expect(results).toHaveLength(2);
    expect(toApiString(s.expectedClosingBalance)).toBe('1500');
  });

  it('provides diagnostic health status via getDrawerHealthProbe (DRW-S12)', async () => {
    const models = {
      CashDrawerShift: {
        find: vi.fn(() => chain([]))
      }
    };

    const health = await getDrawerHealthProbe({ drawerModels: models });
    expect(health.status).toBe('HEALTHY');
    expect(health.unclosed24hShifts).toBe(0);
    expect(health.stuckClosingShifts).toBe(0);
  });

  it('validates listTransactionsQuery pagination limits up to 100 (DRW-09 / DRW-C17)', () => {
    expect(listTransactionsQuery.safeParse({ limit: '100', page: '2', direction: 'IN' }).success).toBe(true);
    expect(listTransactionsQuery.safeParse({ limit: '101' }).success).toBe(false);
    expect(listTransactionsQuery.safeParse({ paymentMethod: 'INSTAPAY' }).success).toBe(true);
  });

  it('validates movementBody with paymentMethod and standard reason', () => {
    const valid = movementBody.safeParse({
      amount: '50.00',
      accountingClass: 'EXPENSE',
      description: 'شراء بن طارئ',
      reason: 'خامات طارئة',
      paymentMethod: 'CASH',
      expectedVersion: 1
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.paymentMethod).toBe('CASH');
      expect(valid.data.reason).toBe('خامات طارئة');
    }
  });
});
