import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import {
  reserveTable,
  releaseTableReservation,
  transferTableSession,
  voidTableOrderItem,
  closeTableSession
} from '../src/modules/tables/tables.service.js';
import { getTableSummary } from '../src/modules/tables/tables.queries.js';
import { acknowledgeServiceRequest } from '../src/modules/table-services/table-services.service.js';
import { toDecimal128 } from '../src/platform/database/decimal.js';

const id = () => new mongoose.Types.ObjectId();
const chain = (value) => ({ session: async () => value });
const infrastructure = () => ({
  session: {},
  actorId: id(),
  actorType: 'EMPLOYEE',
  requestId: 'test-request-v2',
  sequenceModel: { findOneAndUpdate: async () => ({ value: 1 }) },
  auditModel: { create: async ([v]) => [v] },
  outboxModel: {
    create: async ([v]) => [v],
    find: () => ({
      sort: () => ({ limit: () => ({ session: () => ({ lean: async () => [] }) }) })
    })
  }
});
const money = (v) => toDecimal128(v);

describe('tables v2 features - Category 1 to 5 ratification tests', () => {
  it('reserves a free table and releases reservation correctly', async () => {
    const table = {
      _id: id(),
      tableNumber: 3,
      outOfService: false,
      isReserved: false,
      version: 0,
      save: vi.fn()
    };
    const sessionModel = { findOne: () => chain(null) };
    const reserved = await reserveTable(
      table._id,
      {
        customerName: 'أحمد محمود',
        customerPhone: '01012345678',
        guestCount: 4,
        reservedAt: new Date().toISOString(),
        notes: 'طاولة بجوار النافذة',
        expectedVersion: 0
      },
      {
        ...infrastructure(),
        tablesModels: {
          Table: { findOne: () => chain(table) },
          TableSession: sessionModel
        }
      }
    );

    expect(reserved.isReserved).toBe(true);
    expect(reserved.reservationDetails.customerName).toBe('أحمد محمود');
    expect(table.save).toHaveBeenCalled();

    const released = await releaseTableReservation(
      table._id,
      { expectedVersion: 0 },
      {
        ...infrastructure(),
        tablesModels: { Table: { findOne: () => chain(table) } }
      }
    );
    expect(released.isReserved).toBe(false);
  });

  it('transfers an active table session to another free table', async () => {
    const fromTableId = id();
    const toTableId = id();
    const session = {
      _id: id(),
      tableId: fromTableId,
      tableNumber: 2,
      version: 0,
      status: 'OPEN',
      save: vi.fn()
    };
    const targetTable = {
      _id: toTableId,
      tableNumber: 7,
      outOfService: false,
      isReserved: false,
      save: vi.fn()
    };
    const result = await transferTableSession(
      session._id,
      { targetTableId: toTableId, expectedSessionVersion: 0 },
      {
        ...infrastructure(),
        tablesModels: {
          TableSession: {
            findOne: (q) => chain(q._id ? session : null)
          },
          Table: {
            findById: () => chain(targetTable)
          }
        }
      }
    );

    expect(result.session.tableId).toBe(toTableId);
    expect(result.session.tableNumber).toBe(7);
    expect(result.session.transferredFromTableId).toBe(fromTableId);
    expect(session.save).toHaveBeenCalled();
  });

  it('voids an item from an active table session order', async () => {
    const session = {
      _id: id(),
      activeOrderId: id(),
      version: 0,
      status: 'OPEN',
      tableNumber: 4,
      save: vi.fn()
    };
    const cancelItem = vi.fn(async () => ({
      cancelledItem: { _id: id(), status: 'CANCELLED' },
      totals: { total: '50' }
    }));

    const result = await voidTableOrderItem(
      session._id,
      {
        orderItemId: id(),
        reason: 'طلب العميل إلغاء الصنف قبل التحضير',
        expectedSessionVersion: 0,
        expectedOrderVersion: 1
      },
      {
        ...infrastructure(),
        tablesModels: {
          TableSession: { findOne: () => chain(session) }
        },
        tablesOrderModule: { cancelItem }
      }
    );

    expect(cancelItem).toHaveBeenCalledTimes(1);
    expect(result.cancelledItem.status).toBe('CANCELLED');
    expect(session.save).toHaveBeenCalled();
  });

  it('supports split payment (cash + card) on closing table session', async () => {
    const session = {
      _id: id(),
      activeOrderId: id(),
      version: 0,
      status: 'OPEN',
      tableId: id(),
      tableNumber: 5,
      save: vi.fn()
    };
    const order = {
      _id: session.activeOrderId,
      version: 1,
      status: 'READY',
      fulfillmentType: 'DINE_IN',
      balanceDue: money('200'),
      total: money('200'),
      eventSequence: 1,
      save: vi.fn()
    };
    const table = { _id: session.tableId, version: 0 };
    const collectCashMock = vi.fn(async () => ({
      payment: { _id: id(), method: 'CASH', amount: '100' },
      drawerTransaction: { _id: id() },
      order: { version: 2 }
    }));
    const collectCardMock = vi.fn(async () => ({
      payment: { _id: id(), method: 'CARD', amount: '100' },
      order: { version: 3 }
    }));
    const finalizeMock = vi.fn(async () => ({ invoice: { _id: id() } }));

    const result = await closeTableSession(
      session._id,
      {
        expectedVersion: 0,
        payment: {
          method: 'SPLIT',
          splits: [
            { method: 'CASH', amount: '100' },
            { method: 'CARD', amount: '100' }
          ]
        }
      },
      {
        ...infrastructure(),
        tablesModels: {
          TableSession: { findOne: () => chain(session) },
          Table: { findById: () => chain(table) }
        },
        tablesOrderModels: {
          Order: {
            findOne: () => chain(order),
            findById: () => chain(order)
          },
          OrderStatusEvent: { create: vi.fn() }
        },
        tablesPaymentsPort: {
          collectCash: collectCashMock,
          collectCard: collectCardMock
        },
        tablesInvoicesPort: { finalize: finalizeMock }
      }
    );

    expect(collectCashMock).toHaveBeenCalledTimes(1);
    expect(collectCardMock).toHaveBeenCalledTimes(1);
    expect(result.payments).toHaveLength(2);
    expect(result.session.status).toBe('CLOSED');
  });

  it('acknowledges a waiter service request transitioning to IN_PROGRESS', async () => {
    const request = {
      _id: id(),
      status: 'OPEN',
      version: 0,
      type: 'WATER_REQUEST',
      tableNumberSnapshot: 4,
      save: vi.fn()
    };
    const eventCreate = vi.fn();
    const result = await acknowledgeServiceRequest(
      request._id,
      { expectedVersion: 0, note: 'جاري إحضار الماء' },
      {
        ...infrastructure(),
        tableServiceModels: {
          TableServiceRequest: { findOne: () => chain(request) },
          TableServiceStatusEvent: { create: eventCreate }
        }
      }
    );

    expect(result.status).toBe('IN_PROGRESS');
    expect(result.acknowledgedAt).toBeDefined();
    expect(eventCreate).toHaveBeenCalled();
  });

  it('retrieves comprehensive getTableSummary for 2-column split view', async () => {
    const tableId = id();
    const activeOrderId = id();
    const sessionId = id();
    const tableLean = {
      _id: tableId,
      tableNumber: 8,
      capacity: 6,
      section: 'TERRACE',
      outOfService: false,
      isReserved: false,
      version: 0
    };
    const sessionLean = {
      _id: sessionId,
      tableId,
      tableNumber: 8,
      guestCount: 3,
      status: 'OPEN',
      activeOrderId,
      version: 0
    };
    const orderLean = {
      _id: activeOrderId,
      orderNumber: 'ORD-100',
      status: 'PREPARING',
      subtotal: money('150'),
      total: money('150'),
      balanceDue: money('150'),
      version: 1
    };
    const itemsLean = [
      {
        _id: id(),
        lineNo: 1,
        roundNumber: 1,
        productId: id(),
        productName: 'إسبريسو',
        sizeName: 'سنجل',
        quantity: 2,
        unitSellingPrice: money('35'),
        lineSubtotal: money('70'),
        status: 'READY'
      },
      {
        _id: id(),
        lineNo: 2,
        roundNumber: 2,
        productId: id(),
        productName: 'تشيز كيك',
        sizeName: 'قطعة',
        quantity: 1,
        unitSellingPrice: money('80'),
        lineSubtotal: money('80'),
        status: 'PREPARING'
      }
    ];

    const summary = await getTableSummary(tableId, {
      tablesModels: {
        Table: { findById: () => ({ lean: async () => tableLean }) },
        TableSession: {
          findOne: () => ({ lean: async () => sessionLean }),
          findById: () => ({ lean: async () => sessionLean })
        }
      },
      tablesOrderModels: {
        Order: { findById: () => ({ lean: async () => orderLean }) },
        OrderItem: { find: () => ({ sort: () => ({ lean: async () => itemsLean }) }) }
      }
    });

    expect(summary.table.tableNumber).toBe(8);
    expect(summary.table.section).toBe('TERRACE');
    expect(summary.occupancy).toBe('OCCUPIED');
    expect(summary.session.guestCount).toBe(3);
    expect(summary.items).toHaveLength(2);
    expect(summary.items[0].roundNumber).toBe(1);
    expect(summary.items[1].roundNumber).toBe(2);
  });
});
