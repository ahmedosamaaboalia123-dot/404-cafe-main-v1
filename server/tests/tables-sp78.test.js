import { describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import {
  openTableOrder,
  closeTableSession,
  voidTableOrderItem,
  autoReleaseNoShowReservations
} from '../src/modules/tables/tables.service.js';
import { reviewProposal } from '../src/modules/table-experience/table-experience.service.js';
import { getTablesBoard } from '../src/modules/tables/tables.queries.js';

describe('Sprint 78 (SP-78) Table Lifecycle, Items & Customer Integration Suite', () => {
  it('TBL-C05 & TBL-C06: closeTableSession allows payment via CARD and closing orders in PREPARING or READY states', async () => {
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
      status: 'PREPARING', // TBL-C06: not strictly READY
      balanceDue: { toString: () => '150.00' },
      version: 2,
      save: vi.fn().mockResolvedValue(true)
    };

    const collectCardMock = vi.fn().mockResolvedValue({
      payment: { id: 'pay-1', method: 'CARD', amount: '150.00' },
      order: { version: 3 }
    });

    const finalizeMock = vi.fn().mockResolvedValue({
      invoice: { invoiceNumber: 'INV-001' }
    });

    const context = {
      session: {},
      actorId: new mongoose.Types.ObjectId(),
      tablesPaymentsPort: {
        collectCard: collectCardMock
      },
      tablesInvoicesPort: {
        finalize: finalizeMock
      },
      sequenceModel: { findOneAndUpdate: vi.fn().mockResolvedValue({ value: 10 }) },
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
            session: vi.fn().mockResolvedValue({ _id: new mongoose.Types.ObjectId(), tableNumber: 1 })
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
          }),
          findById: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(mockOrder)
          })
        }
      }
    };

    const result = await closeTableSession(
      sessionId,
      {
        expectedVersion: 1,
        payment: { method: 'CARD', amount: '150.00' }
      },
      context
    );

    expect(collectCardMock).toHaveBeenCalled();
    expect(mockSession.status).toBe('CLOSED');
    expect(result.invoice.invoiceNumber).toBe('INV-001');
  });

  it('TBL-11: openTableOrder links real customerId to table session and order payload', async () => {
    const tableId = new mongoose.Types.ObjectId();
    const customerId = new mongoose.Types.ObjectId();

    const mockTable = {
      _id: tableId,
      tableNumber: 14,
      version: 0,
      outOfService: false,
      isReserved: false,
      save: vi.fn().mockResolvedValue(true)
    };

    const createdSession = {
      _id: new mongoose.Types.ObjectId(),
      status: 'OPEN',
      customerId,
      save: vi.fn().mockResolvedValue(true)
    };

    const confirmOrderMock = vi.fn().mockResolvedValue({
      order: { _id: new mongoose.Types.ObjectId(), customerId },
      items: [],
      totals: {}
    });

    const context = {
      session: {},
      actorId: new mongoose.Types.ObjectId(),
      sequenceModel: { findOneAndUpdate: vi.fn().mockResolvedValue({ value: 3 }) },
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
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(mockTable)
          })
        },
        TableSession: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(null)
          }),
          create: vi.fn().mockResolvedValue([createdSession])
        }
      },
      tablesOrderModule: {
        confirm: confirmOrderMock
      }
    };

    const result = await openTableOrder(
      tableId,
      {
        expectedTableVersion: 0,
        customerId,
        customerName: 'محمود سامي',
        customerPhone: '01011223344',
        items: []
      },
      context
    );

    expect(confirmOrderMock).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: expect.objectContaining({ id: String(customerId) })
      }),
      expect.any(Object)
    );
    expect(result.session.customerId).toEqual(customerId);
  });

  it('TBL-10: autoReleaseNoShowReservations automatically unreserves stale reserved tables', async () => {
    const staleTable = {
      _id: new mongoose.Types.ObjectId(),
      tableNumber: 7,
      isReserved: true,
      reservedFor: 'متأخر',
      reservedUntil: new Date(Date.now() - 3600000), // 1 hour ago
      save: vi.fn().mockResolvedValue(true)
    };

    const context = {
      sequenceModel: { findOneAndUpdate: vi.fn().mockResolvedValue({ value: 1 }) },
      tablesModels: {
        Table: {
          find: vi.fn().mockResolvedValue([staleTable])
        }
      },
      auditModel: { create: vi.fn().mockResolvedValue([{}]) },
      outboxModel: { create: vi.fn().mockResolvedValue([{}]) }
    };

    const result = await autoReleaseNoShowReservations(context);
    expect(result.releasedCount).toBe(1);
    expect(staleTable.isReserved).toBe(false);
    expect(staleTable.reservedFor).toBeUndefined();
    expect(staleTable.save).toHaveBeenCalled();
  });

  it('TBL-13: voidTableOrderItem voids individual order item without closing or cancelling whole session', async () => {
    const sessionId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();
    const orderItemId = new mongoose.Types.ObjectId();

    const mockSession = {
      _id: sessionId,
      activeOrderId: orderId,
      tableNumber: 5,
      version: 1,
      status: 'OPEN',
      save: vi.fn().mockResolvedValue(true)
    };

    const cancelItemMock = vi.fn().mockResolvedValue({
      order: { _id: orderId, version: 3 },
      cancelledItem: { _id: orderItemId, status: 'CANCELLED' }
    });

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
          findById: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue({ _id: new mongoose.Types.ObjectId(), tableNumber: 1 })
          })
        },
        TableSession: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(mockSession)
          })
        }
      },
      tablesOrderModule: {
        cancelItem: cancelItemMock
      }
    };

    const result = await voidTableOrderItem(
      sessionId,
      {
        orderItemId,
        reason: 'طلب العميل إلغاء المشروب',
        expectedSessionVersion: 1,
        expectedOrderVersion: 2
      },
      context
    );

    expect(cancelItemMock).toHaveBeenCalledWith(
      orderId,
      expect.objectContaining({ orderItemId, reason: 'طلب العميل إلغاء المشروب' }),
      expect.any(Object)
    );
    expect(result.cancelledItem.status).toBe('CANCELLED');
    expect(mockSession.status).toBe('OPEN');
  });

  it('TBL-18: reviewProposal updates proposal items and recalculates subtotal during waiter review', async () => {
    const proposalId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();
    const productSizeId = new mongoose.Types.ObjectId();

    const mockProposal = {
      _id: proposalId,
      status: 'WAITING_WAITER',
      version: 1,
      items: [],
      subtotal: '0',
      save: vi.fn().mockResolvedValue(true)
    };

    const mockSnapshot = vi.fn().mockResolvedValue({
      product: { name: 'قهوة تركي' },
      type: { name: 'مشروبات ساخنة' },
      size: { name: 'دبل' },
      unitSellingPrice: '40',
      addons: []
    });

    const context = {
      session: {},
      sequenceModel: { findOneAndUpdate: vi.fn().mockResolvedValue({ value: 1 }) },
      guestProductsPort: { snapshot: mockSnapshot },
      auditModel: { create: vi.fn().mockResolvedValue([{}]) },
      outboxModel: { create: vi.fn().mockResolvedValue([{}]) },
      tableGuestModels: {
        TableOrderProposal: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(mockProposal)
          })
        }
      }
    };

    const result = await reviewProposal(
      proposalId,
      {
        to: 'NEEDS_CHANGES',
        note: 'تم تعديل الكمية إلى 3',
        items: [
          {
            productId,
            productSizeId,
            quantity: 3,
            notes: 'سكر زيادة'
          }
        ],
        expectedVersion: 1
      },
      context
    );

    expect(result.status).toBe('NEEDS_CHANGES');
    expect(result.reviewNote).toBe('تم تعديل الكمية إلى 3');
    expect(result.items.length).toBe(1);
    expect(result.items[0].quantity).toBe(3);
    expect(mockProposal.save).toHaveBeenCalled();
  });

  it('TBL-C04: getTablesBoard computes order items progress directly without heap memory bloat', async () => {
    const tableId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    const mockTable = {
      _id: tableId,
      tableNumber: 1,
      capacity: 4,
      section: 'MAIN',
      outOfService: false,
      isReserved: false
    };

    const mockSession = {
      _id: new mongoose.Types.ObjectId(),
      tableId,
      tableNumber: 1,
      activeOrderId: orderId,
      status: 'OPEN',
      guestCount: 2
    };

    const mockOrder = {
      _id: orderId,
      orderNumber: 'ORD-1001',
      status: 'PREPARING',
      total: { toString: () => '120.00' }
    };

    const aggregateMock = vi.fn().mockResolvedValue([
      { _id: orderId, total: 3, ready: 2 }
    ]);

    const context = {
      tablesModels: {
        Table: {
          find: vi.fn().mockReturnValue({
            sort: vi.fn().mockReturnValue({
              lean: vi.fn().mockResolvedValue([mockTable])
            })
          })
        },
        TableSession: {
          find: vi.fn().mockReturnValue({
            lean: vi.fn().mockResolvedValue([mockSession])
          })
        }
      },
      tablesOrderModels: {
        Order: {
          find: vi.fn().mockReturnValue({
            lean: vi.fn().mockResolvedValue([mockOrder])
          })
        },
        OrderItem: {
          aggregate: aggregateMock
        }
      }
    };

    const board = await getTablesBoard(context);
    expect(aggregateMock).toHaveBeenCalled();
    expect(board.tables[0].order.progress).toEqual({ ready: 2, total: 3 });
  });
});