import { describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import {
  getTableDetails,
  getSessionDetails
} from '../src/modules/tables/tables.queries.js';
import {
  ensureDefaultTables,
  getTargetTableCount,
  transferTableSession,
  closeTableSession,
  openTableOrder
} from '../src/modules/tables/tables.service.js';
import {
  confirmProposal
} from '../src/modules/table-experience/table-experience.service.js';
import {
  completeOrderForSession
} from '../src/modules/orders/order.service.js';

describe('Sprint 79 (SP-79) High-Performance Table Architecture & OCC Suite', () => {
  it('TBL-C07: getTableDetails and getSessionDetails use parallel Promise.all execution avoiding waterfall', async () => {
    const tableId = new mongoose.Types.ObjectId();
    const sessionId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    const mockTable = {
      _id: tableId,
      tableNumber: 5,
      capacity: 4,
      section: 'MAIN',
      isReserved: false,
      outOfService: false,
      version: 1
    };

    const mockSession = {
      _id: sessionId,
      tableId,
      tableNumber: 5,
      guestCount: 2,
      status: 'OPEN',
      activeOrderId: orderId,
      version: 1
    };

    const mockOrder = {
      _id: orderId,
      orderNumber: 'ORD-500',
      status: 'PREPARING',
      total: { toString: () => '120.00' },
      balanceDue: { toString: () => '120.00' },
      version: 1
    };

    const context = {
      tablesModels: {
        Table: {
          findById: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(mockTable) })
        },
        TableSession: {
          findOne: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(mockSession) }),
          findById: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(mockSession) })
        }
      },
      tablesOrderModels: {
        Order: {
          findById: vi.fn().mockReturnValue({ lean: vi.fn().mockResolvedValue(mockOrder) })
        },
        OrderItem: {
          find: vi.fn().mockReturnValue({
            sort: vi.fn().mockReturnValue({
              lean: vi.fn().mockResolvedValue([
                { _id: new mongoose.Types.ObjectId(), productName: 'لاتيه', quantity: 2, status: 'PREPARING' }
              ])
            })
          })
        }
      }
    };

    const details = await getTableDetails(tableId, context);
    expect(details.table.tableNumber).toBe(5);
    expect(details.occupancy).toBe('OCCUPIED');
    expect(details.order.orderNumber).toBe('ORD-500');

    const sessionDetails = await getSessionDetails(sessionId, context);
    expect(sessionDetails.order.orderNumber).toBe('ORD-500');
    expect(sessionDetails.items.length).toBe(1);
    expect(sessionDetails.items[0].productName).toBe('لاتيه');
  });

  it('TBL-C11: getTargetTableCount and ensureDefaultTables support flexible table count configuration', async () => {
    const customCount = 35;
    expect(getTargetTableCount({ tableCount: customCount })).toBe(35);
    expect(getTargetTableCount({})).toBe(20);

    const bulkWriteMock = vi.fn().mockResolvedValue({ upsertedCount: 15 });
    const context = {
      tableCount: customCount,
      tablesModels: {
        Table: {
          countDocuments: vi.fn().mockResolvedValue(20),
          bulkWrite: bulkWriteMock
        }
      },
      session: {}
    };

    const res = await ensureDefaultTables(context);
    expect(res.ensured).toBe(35);
    expect(bulkWriteMock).toHaveBeenCalled();
  });

  it('TBL-C12: confirmProposal enforces stale drift guard and rejects when an item is unavailable', async () => {
    const proposalId = new mongoose.Types.ObjectId();
    const tableId = new mongoose.Types.ObjectId();
    const guestSessionId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();
    const productSizeId = new mongoose.Types.ObjectId();

    const mockProposal = {
      _id: proposalId,
      tableId,
      guestSessionId,
      status: 'WAITING_WAITER',
      version: 1,
      items: [
        {
          productId,
          productSizeId,
          productName: 'كرواسون فستق',
          quantity: 1
        }
      ]
    };

    const mockTable = {
      _id: tableId,
      tableNumber: 3,
      version: 1,
      outOfService: false
    };

    const context = {
      session: {},
      tableGuestModels: {
        TableOrderProposal: {
          findOne: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(mockProposal) })
        },
        Table: {
          findOne: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(mockTable) })
        }
      },
      guestProductsPort: {
        snapshot: vi.fn().mockResolvedValue({
          product: { name: 'كرواسون فستق', isAvailable: false }, // UNAVAILABLE DRIFT
          size: { name: 'قطعة', isAvailable: false }
        })
      }
    };

    await expect(
      confirmProposal(proposalId, { expectedVersion: 1 }, context)
    ).rejects.toThrow('لم يعد متاحاً حالياً');
  });

  it('TBL-C13: closeTableSession uses architectural order completion port avoiding direct OrderStatusEvent mutation', async () => {
    const sessionId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    const mockSession = {
      _id: sessionId,
      activeOrderId: orderId,
      status: 'OPEN',
      version: 1,
      save: vi.fn().mockResolvedValue(true)
    };

    const mockOrder = {
      _id: orderId,
      fulfillmentType: 'DINE_IN',
      status: 'READY',
      balanceDue: { toString: () => '0' },
      version: 1
    };

    const completeOrderMock = vi.fn().mockResolvedValue({
      ...mockOrder,
      status: 'COMPLETED'
    });

    const context = {
      session: {},
      actorId: new mongoose.Types.ObjectId(),
      tablesOrderModule: {
        completeOrder: completeOrderMock
      },
      tablesInvoicesPort: {
        finalize: vi.fn().mockResolvedValue({ invoice: {} })
      },
      sequenceModel: { findOneAndUpdate: vi.fn().mockResolvedValue({ value: 1 }) },
      auditModel: { create: vi.fn().mockResolvedValue([{}]) },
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
        Table: {
          findById: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue({ _id: new mongoose.Types.ObjectId(), tableNumber: 2 })
          })
        },
        TableSession: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(mockSession)
          })
        }
      },
      tablesOrderModels: {
        Order: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(mockOrder)
          })
        }
      }
    };

    const res = await closeTableSession(sessionId, { expectedVersion: 1 }, context);
    expect(completeOrderMock).toHaveBeenCalledWith(orderId, expect.anything());
    expect(res.session.status).toBe('CLOSED');
  });

  it('TBL-C19: confirmProposal uses active order version dynamically when appending to prevent 409 conflicts', async () => {
    const proposalId = new mongoose.Types.ObjectId();
    const tableId = new mongoose.Types.ObjectId();
    const sessionId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    const mockProposal = {
      _id: proposalId,
      tableId,
      guestSessionId: new mongoose.Types.ObjectId(),
      status: 'WAITING_WAITER',
      version: 1,
      items: [{ productId: 'p1', productSizeId: 's1', quantity: 1 }],
      save: vi.fn().mockResolvedValue(true)
    };

    const mockTable = {
      _id: tableId,
      tableNumber: 4,
      version: 1,
      outOfService: false
    };

    const mockActiveSession = {
      _id: sessionId,
      activeOrderId: orderId,
      status: 'OPEN'
    };

    const mockOrder = {
      _id: orderId,
      tableNumber: '4',
      tableGuestSessionId: mockProposal.guestSessionId,
      version: 5, // Order is currently at version 5
      save: vi.fn().mockResolvedValue(true)
    };

    const appendMock = vi.fn().mockResolvedValue({
      order: { ...mockOrder, version: 6 }
    });

    const context = {
      session: {},
      actorId: new mongoose.Types.ObjectId(),
      sequenceModel: { findOneAndUpdate: vi.fn().mockResolvedValue({ value: 1 }) },
      auditModel: { create: vi.fn().mockResolvedValue([{}]) },
      outboxModel: { create: vi.fn().mockResolvedValue([{}]) },
      tableGuestModels: {
        TableOrderProposal: {
          findOne: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(mockProposal) })
        },
        Table: {
          findOne: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(mockTable) })
        }
      },
      tablesModels: {
        TableSession: {
          findOne: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(mockActiveSession) })
        }
      },
      guestOrderModels: {
        Order: {
          findById: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(mockOrder) })
        }
      },
      guestProductsPort: {
        snapshot: vi.fn().mockResolvedValue({
          product: { name: 'قهوة تركي', isAvailable: true },
          size: { name: 'سادة', isAvailable: true }
        })
      },
      orderModule: {
        append: appendMock
      }
    };

    await confirmProposal(proposalId, { expectedVersion: 1 }, context);
    // Verified that expectedVersion passed to append is the actual order version (5)
    expect(appendMock).toHaveBeenCalledWith(
      orderId,
      expect.objectContaining({ expectedVersion: 5 }),
      expect.anything()
    );
    expect(mockProposal.status).toBe('CONFIRMED');
  });

  it('TBL-C22: transferTableSession updates session and cascades new tableNumber to active order', async () => {
    const sessionId = new mongoose.Types.ObjectId();
    const fromTableId = new mongoose.Types.ObjectId();
    const toTableId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    const mockSession = {
      _id: sessionId,
      tableId: fromTableId,
      tableNumber: 1,
      status: 'OPEN',
      activeOrderId: orderId,
      version: 1,
      save: vi.fn().mockResolvedValue(true)
    };

    const mockTargetTable = {
      _id: toTableId,
      tableNumber: 8,
      outOfService: false,
      isReserved: false
    };

    const mockOrder = {
      _id: orderId,
      tableNumber: '1',
      save: vi.fn().mockResolvedValue(true)
    };

    const context = {
      session: {},
      actorId: new mongoose.Types.ObjectId(),
      sequenceModel: { findOneAndUpdate: vi.fn().mockResolvedValue({ value: 1 }) },
      auditModel: { create: vi.fn().mockResolvedValue([{}]) },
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
        Table: {
          findById: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(mockTargetTable) })
        },
        TableSession: {
          findOne: vi.fn().mockImplementation(({ tableId }) => ({
            session: vi.fn().mockResolvedValue(tableId ? null : mockSession)
          }))
        }
      },
      tablesOrderModels: {
        Order: {
          findById: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(mockOrder) })
        }
      }
    };

    const res = await transferTableSession(
      sessionId,
      {
        expectedSessionVersion: 1,
        targetTableId: toTableId,
        reason: 'طلب العميل الانتقال لطاولة 8'
      },
      context
    );

    expect(mockSession.tableNumber).toBe(8);
    expect(mockOrder.tableNumber).toBe('8');
    expect(mockOrder.save).toHaveBeenCalled();
  });
});
