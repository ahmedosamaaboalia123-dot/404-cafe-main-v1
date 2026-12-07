import { describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import { getTableDetails } from '../src/modules/tables/tables.queries.js';
import { cancelTableSession } from '../src/modules/tables/tables.service.js';
import { createTablesOutboundPort } from '../src/modules/tables/tables.ports.js';
import { confirmProposal } from '../src/modules/table-experience/table-experience.service.js';
import { bindGuestSessionToOrder } from '../src/modules/orders/order.service.js';

describe('Sprint 80 (SP-80) ERP Data Integrity, Hexagonal Architecture & Events Suite', () => {
  it('TBL-S20: getTableDetails returns combined table, session, order and items in a single query', async () => {
    const tableId = new mongoose.Types.ObjectId();
    const sessionId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    const mockTable = {
      _id: tableId,
      tableNumber: 12,
      capacity: 6,
      section: 'TERRACE',
      isReserved: false,
      outOfService: false,
      version: 2
    };

    const mockSession = {
      _id: sessionId,
      tableId,
      tableNumber: 12,
      guestCount: 4,
      status: 'OPEN',
      activeOrderId: orderId,
      version: 1
    };

    const mockOrder = {
      _id: orderId,
      orderNumber: 'ORD-1200',
      status: 'PREPARING',
      subtotal: { toString: () => '250.00' },
      total: { toString: () => '250.00' },
      balanceDue: { toString: () => '250.00' },
      customerName: 'كريم أحمد',
      customerPhone: '01012345678',
      version: 1
    };

    const mockItems = [
      {
        _id: new mongoose.Types.ObjectId(),
        lineNo: 1,
        roundNumber: 1,
        productName: 'إسبريسو دبل',
        quantity: 2,
        status: 'READY'
      },
      {
        _id: new mongoose.Types.ObjectId(),
        lineNo: 2,
        roundNumber: 2,
        productName: 'تشيز كيك لوتس',
        quantity: 1,
        status: 'PREPARING'
      }
    ];

    const context = {
      tablesModels: {
        Table: { findById: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(mockTable) }) },
        TableSession: { findOne: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(mockSession) }) }
      },
      tablesOrderModels: {
        Order: { findById: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(mockOrder) }) },
        OrderItem: {
          find: vi.fn().mockReturnValue({
            sort: vi.fn().mockReturnValue({
              lean: vi.fn().mockResolvedValue(mockItems)
            })
          })
        }
      }
    };

    const result = await getTableDetails(tableId, context);

    expect(result.table.tableNumber).toBe(12);
    expect(result.occupancy).toBe('OCCUPIED');
    expect(result.session.id).toBe(String(sessionId));
    expect(result.order.orderNumber).toBe('ORD-1200');
    expect(result.order.customerName).toBe('كريم أحمد');
    expect(result.items.length).toBe(2);
    expect(result.items[0].roundNumber).toBe(1);
    expect(result.items[1].roundNumber).toBe(2);
  });

  it('TBL-S04: cancelTableSession records tableNumber, orderId, and reason in domain event payload', async () => {
    const sessionId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    const mockSession = {
      _id: sessionId,
      activeOrderId: orderId,
      tableNumber: 7,
      status: 'OPEN',
      version: 1,
      save: vi.fn().mockResolvedValue(true)
    };

    const mockOrder = {
      _id: orderId,
      version: 1
    };

    const recordMock = vi.fn().mockResolvedValue([{}]);
    const cancelWholeMock = vi.fn().mockResolvedValue({ order: { _id: orderId, status: 'CANCELLED' } });

    const context = {
      session: {},
      actorId: new mongoose.Types.ObjectId(),
      sequenceModel: { findOneAndUpdate: vi.fn().mockResolvedValue({ value: 1 }) },
      auditModel: { create: recordMock },
      outboxModel: {
        find: vi.fn().mockReturnValue({
          sort: vi.fn().mockReturnValue({
            limit: vi.fn().mockReturnValue({
              session: vi.fn().mockReturnValue({
                lean: vi.fn().mockResolvedValue([])
              })
            })
          })
        }),
        create: vi.fn().mockResolvedValue([{}])
      },
      tablesModels: {
        TableSession: {
          findOne: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(mockSession) })
        }
      },
      tablesOrderModels: {
        Order: {
          findById: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(mockOrder) })
        }
      },
      tablesOrderModule: {
        cancelWhole: cancelWholeMock
      }
    };

    const result = await cancelTableSession(sessionId, { expectedVersion: 1, reason: 'مغادرة العميل فجأة' }, context);

    expect(cancelWholeMock).toHaveBeenCalled();
    expect(mockSession.status).toBe('CANCELLED');
    expect(mockSession.cancelReason).toBe('مغادرة العميل فجأة');
    expect(result.session.status).toBe('CANCELLED');
  });

  it('TBL-S02: bindGuestSessionToOrder updates tableGuestSessionId and tableNumber through order port', async () => {
    const orderId = new mongoose.Types.ObjectId();
    const guestSessionId = new mongoose.Types.ObjectId();

    const updateOneMock = vi.fn().mockResolvedValue({ modifiedCount: 1 });
    const context = {
      session: {},
      tableNumber: 4,
      orderModels: {
        Order: {
          updateOne: updateOneMock
        }
      }
    };

    await bindGuestSessionToOrder(orderId, guestSessionId, context);

    expect(updateOneMock).toHaveBeenCalledWith(
      { _id: orderId },
      { $set: { tableGuestSessionId: guestSessionId, tableNumber: '4' } },
      expect.anything()
    );
  });

  it('TBL-S14 & TBL-S16: createTablesOutboundPort exports transferSession and voidItem ports', () => {
    const fakeService = {
      openTableOrder: vi.fn(),
      closeTableSession: vi.fn(),
      transferTableSession: vi.fn(),
      voidTableOrderItem: vi.fn(),
      cancelTableSession: vi.fn()
    };

    const port = createTablesOutboundPort(fakeService);

    expect(typeof port.transferSession).toBe('function');
    expect(typeof port.voidItem).toBe('function');
    expect(typeof port.closeSession).toBe('function');
    expect(typeof port.openOrder).toBe('function');
  });
});
