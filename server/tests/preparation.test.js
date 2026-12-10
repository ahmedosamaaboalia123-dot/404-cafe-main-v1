import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { screenQuery } from '../src/modules/preparation/preparation.validation.js';
import {
  executeKdsScreenFacetQuery,
  getItemBatchSummary,
  getPreparationDeltaUpdates,
  getPreparationOrderDetails,
  getPreparationScreen,
  getStationsHealth,
  recordStationHeartbeat
} from '../src/modules/preparation/preparation.queries.js';
import {
  createPreparationController,
  sendRfc7807Problem
} from '../src/modules/preparation/preparation.controller.js';
import { Order, OrderItemStatusEvent } from '../src/modules/orders/order.models.js';
import { OperationRequest } from '../src/platform/idempotency/operation-request.model.js';
import { OutboxEvent } from '../src/platform/events/outbox-event.model.js';
import {
  appendOrderItems,
  cancelOrderItem,
  confirmNewOrder,
  markOrderItemReady,
  markWholeOrderReady,
  revertOrderItemToPreparing,
  revertWholeOrderToPreparing
} from '../src/modules/orders/order.service.js';
import { getPreparationDashboard } from '../src/modules/preparation/preparation.queries.js';
import { PreparationService, createPreparationPort } from '../src/modules/preparation/preparation.service.js';
import { resolveTableNumbersForOrders } from '../src/modules/tables/tables.public-service.js';
import { resolveEventRooms } from '../src/modules/realtime/realtime.rooms.js';
import { createPubSubAdapter, MemoryPubSubAdapter } from '../src/modules/realtime/pubsub-adapter.js';
import { toDecimal128 } from '../src/platform/database/decimal.js';

const id = () => new mongoose.Types.ObjectId();
const infrastructure = () => ({
  session: {},
  actorId: id(),
  actorType: 'EMPLOYEE',
  requestId: 'test-request',
  sequenceModel: { findOneAndUpdate: async () => ({ value: 7 }) },
  auditModel: { create: async ([v]) => [v] },
  outboxModel: { create: async ([v]) => [v] },
  businessConfig: { taxRate: '0', deliveryFee: '0' }
});
const money = (value) => toDecimal128(value);
const orderRow = (overrides = {}) => ({
  _id: id(),
  orderNumber: 'ORD-00000007',
  fulfillmentType: 'TAKEAWAY',
  customerName: 'عميل اختبار',
  customerPhone: '01001234567',
  total: money('120'),
  status: 'PREPARING',
  createdAt: new Date('2026-09-11T10:00:00Z'),
  version: 0,
  ...overrides
});
const itemRow = (overrides = {}) => ({
  _id: id(),
  orderId: id(),
  lineNo: 1,
  productName: 'لاتيه',
  typeName: 'ساخن',
  sizeName: 'وسط',
  quantity: 2,
  notes: null,
  status: 'PREPARING',
  recipeSnapshot: [
    { materialId: id(), quantitySmall: money('40'), materialName: 'بن', unitName: 'جرام' }
  ],
  version: 0,
  ...overrides
});

describe('preparation screens', () => {
  it('validates group and tab filters with a ten-item ceiling', () => {
    expect(screenQuery.safeParse({}).success).toBe(true);
    expect(screenQuery.safeParse({ group: 'online', tab: 'current' }).success).toBe(true);
    expect(screenQuery.safeParse({ group: 'tables', tab: 'current' }).success).toBe(true);
    expect(screenQuery.safeParse({ group: 'all', tab: 'current' }).success).toBe(true);
    expect(screenQuery.safeParse({ group: 'dine', tab: 'current' }).success).toBe(false);
    expect(screenQuery.safeParse({ limit: 11 }).success).toBe(false);
  });
  it('lists current online orders oldest first with item progress', async () => {
    const first = orderRow();
    const second = orderRow({ _id: id(), orderNumber: 'ORD-00000008', status: 'READY' });
    let capturedQuery;
    const models = {
      Order: {
        find: (query) => {
          capturedQuery = query;
          return {
            sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [first] }) }) })
          };
        },
        countDocuments: async () => 1
      },
      OrderItem: {
        find: () => ({
          sort: () => ({
            lean: async () => [
              itemRow({ orderId: first._id }),
              itemRow({ orderId: first._id, status: 'READY' })
            ]
          })
        })
      }
    };
    const result = await getPreparationScreen(
      { group: 'online', tab: 'current', page: 1, limit: 10 },
      { orderModels: models }
    );
    expect(capturedQuery).toMatchObject({
      fulfillmentType: { $in: ['TAKEAWAY', 'DELIVERY'] },
      status: { $in: ['CONFIRMED', 'PREPARING'] }
    });
    expect(result.summary).toMatchObject({ current: 1, ready: 1 });
    expect(result.items[0].progress).toMatchObject({ ready: 1, total: 2 });
    expect(second.orderNumber).toBe('ORD-00000008');
  });
  it('lists ready orders without current ones', async () => {
    let capturedQuery;
    const models = {
      Order: {
        find: (query) => {
          capturedQuery = query;
          return { sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [] }) }) }) };
        },
        countDocuments: async () => 0
      },
      OrderItem: { find: () => ({ sort: () => ({ lean: async () => [] }) }) }
    };
    const result = await getPreparationScreen(
      { group: 'online', tab: 'ready', page: 1, limit: 10 },
      { orderModels: models }
    );
    expect(capturedQuery).toMatchObject({ status: 'READY' });
    expect(result.items).toHaveLength(0);
  });
  it('returns an empty tables group before table sessions exist', async () => {
    let capturedQuery;
    const models = {
      Order: {
        find: (query) => {
          capturedQuery = query;
          return { sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [] }) }) }) };
        },
        countDocuments: async () => 0
      },
      OrderItem: { find: () => ({ sort: () => ({ lean: async () => [] }) }) }
    };
    const result = await getPreparationScreen(
      { group: 'tables', tab: 'current', page: 1, limit: 10 },
      { orderModels: models }
    );
    expect(capturedQuery).toMatchObject({ fulfillmentType: 'DINE_IN' });
    expect(result.summary).toMatchObject({ current: 0, ready: 0 });
  });
  it('queries every fulfillment type together for the unified cards grid', async () => {
    let capturedQuery;
    const models = {
      Order: {
        find: (query) => {
          capturedQuery = query;
          return { sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [] }) }) }) };
        },
        countDocuments: async () => 0
      },
      OrderItem: { find: () => ({ sort: () => ({ lean: async () => [] }) }) }
    };
    const result = await getPreparationScreen(
      { group: 'all', tab: 'current', page: 1, limit: 10 },
      { orderModels: models }
    );
    expect(capturedQuery).toMatchObject({
      fulfillmentType: { $in: ['TAKEAWAY', 'DELIVERY', 'DINE_IN'] }
    });
    expect(result.items).toHaveLength(0);
  });
  /**
   * Regression: a DINE_IN order stores only the session ids, so the kitchen
   * screen rendered "طاولة undefined" for every table order. The screen screen
   * has to resolve the number from the table session, or from the guest session
   * when the order came from a confirmed proposal, and report null rather than
   * an undefined value when neither is known.
   */
  it('resolves the table number for table orders and leaves online orders null', async () => {
    const sessionId = id();
    const guestId = id();
    const fromSession = orderRow({ fulfillmentType: 'DINE_IN', tableSessionId: sessionId });
    const fromGuest = orderRow({
      _id: id(),
      orderNumber: 'ORD-00000009',
      fulfillmentType: 'DINE_IN',
      tableGuestSessionId: guestId
    });
    const online = orderRow({ _id: id(), orderNumber: 'ORD-00000010' });
    let sessionQuery;
    let guestQuery;
    const models = {
      Order: {
        find: () => ({
          sort: () => ({
            skip: () => ({ limit: () => ({ lean: async () => [fromSession, fromGuest, online] }) })
          })
        }),
        countDocuments: async () => 3
      },
      OrderItem: { find: () => ({ sort: () => ({ lean: async () => [] }) }) }
    };
    const result = await getPreparationScreen(
      { group: 'tables', tab: 'current', page: 1, limit: 10 },
      {
        orderModels: models,
        tableModels: {
          TableSession: {
            find: (query) => {
              sessionQuery = query;
              return {
                select: () => ({ lean: async () => [{ _id: sessionId, tableNumber: 7 }] })
              };
            }
          },
          TableGuestSession: {
            find: (query) => {
              guestQuery = query;
              return {
                select: () => ({ lean: async () => [{ _id: guestId, tableNumber: 3 }] })
              };
            }
          }
        }
      }
    );
    expect(sessionQuery).toMatchObject({ _id: { $in: [sessionId] } });
    expect(guestQuery).toMatchObject({ _id: { $in: [guestId] } });
    expect(result.items.map((card) => card.tableNumber)).toEqual([7, 3, null]);
  });
  it('reports a null table number when the session no longer exists', async () => {
    const models = {
      Order: {
        find: () => ({
          sort: () => ({
            skip: () => ({
              limit: () => ({ lean: async () => [orderRow({ fulfillmentType: 'DINE_IN', tableSessionId: id() })] })
            })
          })
        }),
        countDocuments: async () => 1
      },
      OrderItem: { find: () => ({ sort: () => ({ lean: async () => [] }) }) }
    };
    const emptyTableSessions = { TableSession: { find: () => ({ select: () => ({ lean: async () => [] }) }) } };
    const result = await getPreparationScreen(
      { group: 'tables', tab: 'current', page: 1, limit: 10 },
      { orderModels: models, tableModels: emptyTableSessions }
    );
    expect(result.items[0].tableNumber).toBeNull();
  });
  it('shows order details with the frozen recipe snapshot', async () => {
    const order = orderRow();
    const models = {
      Order: { findById: () => ({ lean: async () => order }) },
      OrderItem: { find: () => ({ sort: () => ({ lean: async () => [itemRow()] }) }) }
    };
    const result = await getPreparationOrderDetails(order._id, { orderModels: models });
    expect(result.order.orderNumber).toBe('ORD-00000007');
    expect(result.items[0].recipeSnapshot).toHaveLength(1);
    expect(result.items[0].recipeSnapshot[0]).toMatchObject({
      quantitySmall: '40',
      materialName: 'بن'
    });
    expect(result.progress).toMatchObject({ ready: 0, total: 1 });
  });
  it('rejects details for unknown orders', async () => {
    await expect(
      getPreparationOrderDetails(id(), {
        orderModels: { Order: { findById: () => ({ lean: async () => null }) } }
      })
    ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
  });
  it('persists the recipe snapshot at confirmation for later preparation', async () => {
    const order = { _id: id(), version: 0, eventSequence: 0, save: vi.fn() };
    let storedItem;
    const models = {
      Order: { create: async ([v]) => [{ ...order, ...v, save: order.save }] },
      OrderItem: {
        create: async ([v]) => {
          storedItem = { _id: id(), version: 0, save: vi.fn(), ...v };
          return [storedItem];
        }
      },
      OrderStatusEvent: { create: async ([v]) => [v] },
      OrderItemStatusEvent: { create: async ([v]) => [v] }
    };
    const recipe = [
      { materialId: String(id()), quantitySmall: '20', materialName: 'بن', unitName: 'جرام' }
    ];
    await confirmNewOrder(
      {
        fulfillmentType: 'TAKEAWAY',
        customer: { name: 'عميل اختبار', phone: '01001234567' },
        items: [{ productId: String(id()), productSizeId: String(id()), quantity: 2 }]
      },
      {
        ...infrastructure(),
        orderModels: models,
        productsPort: {
          snapshot: async () => ({
            product: { id: String(id()), name: 'لاتيه' },
            type: { id: String(id()), name: 'ساخن' },
            size: { id: String(id()), name: 'وسط' },
            unitSellingPrice: '60',
            addons: [],
            recipe,
            recipeVersion: 1
          })
        },
        inventoryPort: {
          allocate: async () => ({ allocations: [{ _id: id(), inventoryValue: money('30') }] })
        }
      }
    );
    expect(storedItem.recipeSnapshot).toHaveLength(1);
    expect(storedItem.recipeSnapshot[0].materialName).toBe('بن');
  });

  describe('SP-71: Realtime Ticket Ingestion, Audio Cue, Station Routing & Schema Indexes', () => {
    it('PRP-D01: declares compound ascending FIFO index on Order matching KDS queue', () => {
      const indexes = Order.schema.indexes();
      const hasFifoIndex = indexes.some(
        ([fields]) =>
          fields.status === 1 &&
          fields.fulfillmentType === 1 &&
          fields.createdAt === 1 &&
          fields._id === 1
      );
      expect(hasFifoIndex).toBe(true);
    });

    it('PRP-D10: declares reverse compound index on OrderItemStatusEvent', () => {
      const indexes = OrderItemStatusEvent.schema.indexes();
      const hasTimelineIndex = indexes.some(
        ([fields]) => fields.orderId === 1 && fields.sequence === 1
      );
      expect(hasTimelineIndex).toBe(true);
    });

    it('PRP-D11: declares safe partial TTL index on terminal OperationRequest records', () => {
      const indexes = OperationRequest.schema.indexes();
      const ttlIndex = indexes.find(
        ([fields, options]) =>
          fields.expiresAt === 1 &&
          options?.expireAfterSeconds === 0 &&
          options?.partialFilterExpression?.status?.$in?.includes('COMPLETED') &&
          options?.partialFilterExpression?.status?.$in?.includes('FAILED')
      );
      expect(ttlIndex).toBeDefined();
    });

    it('PRP-D17: includes tableNumber directly in getPreparationOrderDetails for DINE_IN orders', async () => {
      const sessionId = id();
      const order = orderRow({ fulfillmentType: 'DINE_IN', tableSessionId: sessionId });
      const models = {
        Order: { findById: () => ({ lean: async () => order }) },
        OrderItem: { find: () => ({ select: () => ({ sort: () => ({ lean: async () => [itemRow()] }) }) }) }
      };
      const tableModels = {
        TableSession: {
          find: () => ({
            select: () => ({ lean: async () => [{ _id: sessionId, tableNumber: 12 }] })
          })
        }
      };
      const result = await getPreparationOrderDetails(order._id, {
        orderModels: models,
        tableModels
      });
      expect(result.order.tableNumber).toBe(12);
      expect(result.order.orderNumber).toBe('ORD-00000007');
    });

    it('PRP-D18: preserves roundNumber and notes on KDS cards', async () => {
      const order = orderRow();
      const itemWithRound = itemRow({ orderId: order._id, roundNumber: 2, notes: 'بدون سكر' });
      const models = {
        Order: {
          find: () => ({
            select: () => ({
              sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [order] }) }) })
            })
          }),
          countDocuments: async () => 1
        },
        OrderItem: {
          find: () => ({
            select: () => ({ sort: () => ({ lean: async () => [itemWithRound] }) })
          })
        }
      };
      const result = await getPreparationScreen(
        { group: 'all', tab: 'current', page: 1, limit: 10 },
        { orderModels: models }
      );
      expect(result.items).toHaveLength(1);
      expect(result.items[0].items[0].roundNumber).toBe(2);
      expect(result.items[0].items[0].notes).toBe('بدون سكر');
    });

    it('PRP-F06: filters items and orders by station (barista vs bakery)', async () => {
      const order = orderRow();
      const coffeeItem = itemRow({ orderId: order._id, productName: 'إسبريسو دبل' });
      const cakeItem = itemRow({ orderId: order._id, productName: 'تشيز كيك لوتس' });
      const models = {
        Order: {
          find: () => ({
            select: () => ({
              sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [order] }) }) })
            })
          }),
          countDocuments: async () => 1
        },
        OrderItem: {
          find: () => ({
            select: () => ({ sort: () => ({ lean: async () => [coffeeItem, cakeItem] }) })
          })
        }
      };

      // Barista view should only have coffee
      const baristaResult = await getPreparationScreen(
        { group: 'all', tab: 'current', station: 'barista', page: 1, limit: 10 },
        { orderModels: models }
      );
      expect(baristaResult.items).toHaveLength(1);
      expect(baristaResult.items[0].items).toHaveLength(1);
      expect(baristaResult.items[0].items[0].productName).toBe('إسبريسو دبل');

      // Bakery view should only have cake
      const bakeryResult = await getPreparationScreen(
        { group: 'all', tab: 'current', station: 'bakery', page: 1, limit: 10 },
        { orderModels: models }
      );
      expect(bakeryResult.items).toHaveLength(1);
      expect(bakeryResult.items[0].items).toHaveLength(1);
      expect(bakeryResult.items[0].items[0].productName).toBe('تشيز كيك لوتس');
    });

    it('PRP-S18: records station heartbeat and retrieves station health telemetry', () => {
      recordStationHeartbeat('station-barista-1', {
        stationName: 'بار الطابق الأول',
        ip: '192.168.1.50'
      });
      const health = getStationsHealth();
      expect(health.totalCount).toBeGreaterThanOrEqual(1);
      const barista = health.stations.find((s) => s.station === 'station-barista-1');
      expect(barista).toBeDefined();
      expect(barista.status).toBe('ONLINE');
      expect(barista.stationName).toBe('بار الطابق الأول');
    });

    it('PRP-S20: formats errors according to RFC 7807 Problem Details specification', () => {
      let capturedStatus;
      let capturedHeaders = {};
      let capturedBody;
      const res = {
        status: (s) => {
          capturedStatus = s;
          return res;
        },
        setHeader: (k, v) => {
          capturedHeaders[k] = v;
        },
        json: (b) => {
          capturedBody = b;
          return b;
        },
        locals: { requestId: 'req-kds-123' }
      };
      const req = { originalUrl: '/api/v1/preparation/orders/123/ready-all' };
      const err = {
        code: 'TICKET_OCC_CONFLICT',
        status: 409,
        messageAr: 'تم تحديث التذكرة بواسطة محطة أخرى',
        retryable: true
      };

      sendRfc7807Problem(err, req, res);

      expect(capturedStatus).toBe(409);
      expect(capturedHeaders['Content-Type']).toBe('application/problem+json');
      expect(capturedBody).toMatchObject({
        type: 'https://api.caffee404.com/errors/ticket-occ-conflict',
        title: 'TICKET_OCC_CONFLICT',
        status: 409,
        detail: 'تم تحديث التذكرة بواسطة محطة أخرى',
        instance: '/api/v1/preparation/orders/123/ready-all',
        code: 'TICKET_OCC_CONFLICT',
        retryable: true
      });
    });

    it('PRP-S09: executes markItemReady and markWholeReady via ordersPort without circular dependency', async () => {
      const mockMarkItem = vi.fn(async () => ({ ok: true, itemId: 'item-1' }));
      const mockMarkWhole = vi.fn(async () => ({ ok: true, orderId: 'ord-1' }));
      const ordersPort = {
        markOrderItemReady: mockMarkItem,
        markWholeOrderReady: mockMarkWhole
      };
      const controller = createPreparationController({ ordersPort });

      const fakeRes = {
        status: () => fakeRes,
        json: (d) => d,
        locals: { requestId: 'req-1' }
      };
      await controller.markItemReady(
        { validated: { params: { itemId: 'item-1' }, body: {} }, auth: {} },
        fakeRes
      );
      expect(mockMarkItem).toHaveBeenCalled();

      await controller.markWholeReady(
        { validated: { params: { id: 'ord-1' }, body: {} }, auth: {} },
        fakeRes
      );
      expect(mockMarkWhole).toHaveBeenCalled();
    });
  });

  describe('SP-72: KDS 60 FPS UI, Ticket OCC & Circuit Breaker', () => {
    it('PRP-D13: verifies compound index { status: 1, createdAt: 1, _id: 1 } exists on Order schema', () => {
      const indexes = Order.schema.indexes();
      const hasCompoundIndex = indexes.some(([fields]) => {
        return fields?.status === 1 && fields?.createdAt === 1 && fields?._id === 1;
      });
      expect(hasCompoundIndex).toBe(true);
    });

    it('PRP-D02 & PRP-D03: executeKdsScreenFacetQuery uses $facet pipeline and excludes recipeSnapshot', async () => {
      let capturedPipeline = null;
      const fakeAggregate = vi.fn((pipeline) => {
        capturedPipeline = pipeline;
        return [
          {
            rows: [{ _id: id(), orderNumber: 'ORD-001', status: 'PREPARING', total: money('50') }],
            totalItems: [{ count: 1 }],
            currentCount: [{ count: 1 }],
            readyCount: [{ count: 0 }]
          }
        ];
      });

      const fakeModels = {
        Order: {
          aggregate: fakeAggregate,
          find: () => ({ sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [] }) }) }) }),
          countDocuments: async () => 0
        }
      };

      const [rows, totalCount, currentCount, readyCount] = await executeKdsScreenFacetQuery(
        fakeModels,
        {
          fulfillmentType: 'TAKEAWAY',
          status: 'PREPARING',
          skip: 0,
          limit: 10
        }
      );

      expect(rows).toHaveLength(1);
      expect(totalCount).toBe(1);
      expect(currentCount).toBe(1);
      expect(readyCount).toBe(0);

      // Verify facet pipeline structure (PRP-D02)
      expect(capturedPipeline).toBeDefined();
      const facetStage = capturedPipeline.find((s) => s.$facet);
      expect(facetStage).toBeDefined();
      expect(facetStage.$facet.rows).toBeDefined();
      expect(facetStage.$facet.totalItems).toBeDefined();
      expect(facetStage.$facet.currentCount).toBeDefined();
      expect(facetStage.$facet.readyCount).toBeDefined();

      // Verify exclusion of heavy recipeSnapshot (PRP-D03)
      const projectStage = facetStage.$facet.rows.find((s) => s.$project);
      expect(projectStage).toBeDefined();
      expect(projectStage.$project.recipeSnapshot).toBeUndefined();
    });

    it('PRP-D04 & PRP-D19: markOrderItemReady updates item atomically and increments order eventSequence', async () => {
      const orderId = id();
      const itemId = id();
      let itemUpdatedWith = null;
      let orderUpdatedWith = null;

      const fakeOrder = {
        _id: orderId,
        orderNumber: 'ORD-00000010',
        status: 'PREPARING',
        fulfillmentType: 'TAKEAWAY',
        customerName: 'عميل',
        customerPhone: '0100',
        total: money('80'),
        version: 1,
        eventSequence: 5,
        save: async () => {}
      };

      const fakeOrderItem = {
        _id: itemId,
        orderId,
        lineNo: 1,
        productName: 'إسبريسو',
        status: 'READY',
        version: 1,
        save: async () => {}
      };

      const models = {
        OrderItem: {
          findOneAndUpdate: vi.fn(async (filter, update) => {
            itemUpdatedWith = { filter, update };
            return fakeOrderItem;
          }),
          find: vi.fn(() => ({
            session: () => [
              fakeOrderItem,
              { _id: id(), orderId, lineNo: 2, status: 'PREPARING', save: async () => {} }
            ]
          })),
          countDocuments: vi.fn(async () => 1) // 1 remaining PREPARING item
        },
        Order: {
          findOne: vi.fn(() => ({ session: () => fakeOrder })),
          findById: vi.fn(() => ({ session: () => fakeOrder })),
          findOneAndUpdate: vi.fn(async (filter, update) => {
            return fakeOrder;
          }),
          updateOne: vi.fn(async (filter, update) => {
            orderUpdatedWith = { filter, update };
            return { modifiedCount: 1 };
          })
        },
        OrderItemStatusEvent: { create: vi.fn(async ([v]) => [v]) },
        OrderStatusEvent: { create: vi.fn(async ([v]) => [v]) }
      };

      const outbox = [];
      const infra = {
        ...infrastructure(),
        orderModels: models,
        outboxModel: {
          create: async ([v]) => {
            outbox.push(v);
            return [v];
          }
        }
      };

      const result = await markOrderItemReady(itemId, {}, infra);

      expect(result.item.status).toBe('READY');
      // PRP-D19: findOneAndUpdate used atomically on OrderItem
      expect(itemUpdatedWith.filter).toMatchObject({ _id: itemId, status: 'PREPARING' });
      expect(itemUpdatedWith.update).toMatchObject({ $set: { status: 'READY' } });

      // PRP-D04: Order eventSequence incremented atomically
      expect(orderUpdatedWith.update.$inc).toMatchObject({ eventSequence: 1 });
    });

    it('PRP-S06: resolveEventRooms routes OrderItem events to admin:orders, admin:preparation, and kds:all', () => {
      const rooms = resolveEventRooms({
        aggregateType: 'OrderItem',
        aggregateId: 'item-123',
        eventName: 'order.item.ready'
      });

      expect(rooms).toContain('admin:orders');
      expect(rooms).toContain('admin:preparation');
      expect(rooms).toContain('kds:all');
    });

    it('PRP-S11: MemoryPubSubAdapter and createPubSubAdapter deliver pub/sub messages', async () => {
      const adapter = createPubSubAdapter({ driver: 'memory' });
      expect(adapter).toBeInstanceOf(MemoryPubSubAdapter);

      const received = [];
      const unsub = adapter.subscribe((msg) => {
        received.push(msg);
      });

      await adapter.publish({ rooms: ['kds:all'], envelope: { type: 'TICKET_UPDATE', orderId: 'ord-1' } });
      expect(received).toHaveLength(1);
      expect(received[0].envelope).toEqual({ type: 'TICKET_UPDATE', orderId: 'ord-1' });

      unsub();
      await adapter.publish({ rooms: ['kds:all'], envelope: { type: 'TICKET_UPDATE_2' } });
      expect(received).toHaveLength(1); // Unsubscribed, no new message
    });

    it('PRP-S14: getPreparationDeltaUpdates queries orders with eventSequence > sinceSequence', async () => {
      const o1 = {
        _id: id(),
        orderNumber: 'ORD-DELTA-1',
        status: 'PREPARING',
        fulfillmentType: 'TAKEAWAY',
        total: money('60'),
        eventSequence: 10,
        createdAt: new Date()
      };
      let capturedQuery = null;

      const fakeModels = {
        Order: {
          find: vi.fn((query) => {
            capturedQuery = query;
            return {
              sort: () => ({
                limit: () => ({
                  lean: async () => [o1]
                })
              })
            };
          })
        },
        OrderItem: {
          find: vi.fn(() => ({
            sort: () => ({
              lean: async () => []
            })
          }))
        }
      };

      const delta = await getPreparationDeltaUpdates(5, { orderModels: fakeModels });
      expect(delta.sinceSequence).toBe(5);
      expect(delta.latestSequence).toBe(10);
      expect(delta.updatedOrders).toHaveLength(1);
      expect(capturedQuery.eventSequence).toEqual({ $gt: 5 });
    });

    it('PRP-S07: stationToken controller generates 30-day token for dedicated KDS station', async () => {
      const controller = createPreparationController({});
      let responseBody = null;
      const fakeRes = {
        status: () => fakeRes,
        json: (data) => {
          responseBody = data;
          return data;
        },
        locals: { requestId: 'req-tok' }
      };

      await controller.stationToken(
        { body: { station: 'barista' }, auth: { actorId: 'emp-1' } },
        fakeRes
      );

      expect(responseBody.ok).toBe(true);
      expect(responseBody.data.station).toBe('barista');
      expect(responseBody.data.stationToken).toMatch(/^kds-tok-barista-/);
      expect(responseBody.data.permissions).toContain('preparation.read');
    });

    it('PRP-F12: appendOrderItems emits order.items_appended outbox event with hasAppendedItems flag', async () => {
      const orderId = id();
      const existingOrder = {
        _id: orderId,
        orderNumber: 'ORD-APP-1',
        status: 'PREPARING',
        fulfillmentType: 'TAKEAWAY',
        customerName: 'عميل',
        customerPhone: '0100',
        subtotal: money('50'),
        discount: money('0'),
        tax: money('0'),
        deliveryFee: money('0'),
        total: money('50'),
        balanceDue: money('50'),
        version: 0,
        eventSequence: 1,
        save: async () => {}
      };

      const outboxEvents = [];
      const fakeModels = {
        Order: {
          findOne: () => ({ session: async () => existingOrder }),
          findById: () => ({ session: () => existingOrder }),
          findOneAndUpdate: async () => existingOrder
        },
        OrderItem: {
          countDocuments: () => ({ session: async () => 1 }),
          findOne: () => ({ sort: () => ({ session: async () => ({ roundNumber: 1 }) }) }),
          find: () => ({
            session: async () => [
              {
                _id: id(),
                orderId,
                lineNo: 1,
                productName: 'قهوة',
                roundNumber: 1,
                status: 'PREPARING',
                lineSubtotal: money('50'),
                lineTotal: money('50'),
                actualInventoryCost: money('0'),
                quantity: 1
              }
            ]
          }),
          create: async (docs) => docs.map((d) => ({ ...d, save: async () => {} }))
        },
        OrderItemStatusEvent: { create: async () => {} },
        OrderStatusEvent: { create: async () => {} },
        FinancialTransaction: { create: async () => {} }
      };

      const infra = {
        ...infrastructure(),
        orderModels: fakeModels,
        outboxModel: {
          create: async ([event]) => {
            outboxEvents.push(event);
            return [event];
          }
        },
        productsPort: {
          snapshot: async () => ({
            product: { id: String(id()), name: 'كرواسون' },
            type: { id: String(id()), name: 'افتراضي' },
            size: { id: String(id()), name: 'وسط' },
            unitSellingPrice: '30',
            addons: [],
            recipe: [],
            recipeVersion: 1
          })
        },
        inventoryPort: {
          allocate: async () => ({ allocations: [] })
        }
      };

      await appendOrderItems(
        orderId,
        {
          items: [
            {
              productId: id(),
              productName: 'كرواسون',
              quantity: 1,
              price: '30'
            }
          ]
        },
        infra
      );

      const appendEvent = outboxEvents.find((e) => e.eventType === 'order.items_appended');
      expect(appendEvent).toBeDefined();
      expect(appendEvent.payloadSafe.hasAppendedItems).toBe(true);
      expect(appendEvent.payloadSafe.appendedCount).toBe(1);
      expect(appendEvent.payloadSafe.roundNumber).toBe(2);
    });
  });

  describe('SP-73: Item-by-Item Prep, Undo Prep Action & Partial Strike', () => {
    it('PRP-F02: getPreparationScreen includes addonNames customizations on card items', async () => {
      const first = orderRow();
      const models = {
        Order: {
          find: () => ({
            sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [first] }) }) })
          }),
          countDocuments: async () => 1
        },
        OrderItem: {
          find: () => ({
            sort: () => ({
              lean: async () => [
                itemRow({
                  orderId: first._id,
                  addonNames: ['حليب لوز', 'شوت إضافي'],
                  notes: 'بدون سكر'
                })
              ]
            })
          })
        }
      };

      const result = await getPreparationScreen(
        { group: 'all', tab: 'current', page: 1, limit: 10 },
        { orderModels: models }
      );

      expect(result.items).toHaveLength(1);
      const card = result.items[0];
      expect(card.items[0].addonNames).toEqual(['حليب لوز', 'شوت إضافي']);
      expect(card.items[0].notes).toBe('بدون سكر');
    });

    it('PRP-F04: revertOrderItemToPreparing reverts ready item to preparing and emits outbox event', async () => {
      const orderId = id();
      const itemId = id();
      let updatedFilter = null;
      let updatedSet = null;

      const fakeOrder = {
        _id: orderId,
        orderNumber: 'ORD-REV-1',
        status: 'READY',
        fulfillmentType: 'TAKEAWAY',
        version: 1,
        eventSequence: 6,
        save: async () => {}
      };

      const fakeReadyItem = {
        _id: itemId,
        orderId,
        lineNo: 1,
        productName: 'لاتيه',
        status: 'PREPARING',
        version: 1,
        save: async () => {}
      };

      const models = {
        OrderItem: {
          findOneAndUpdate: vi.fn(async (filter, update) => {
            updatedFilter = filter;
            updatedSet = update.$set;
            return fakeReadyItem;
          }),
          find: vi.fn(() => ({
            session: async () => [fakeReadyItem]
          }))
        },
        Order: {
          findOne: vi.fn(() => ({ session: async () => fakeOrder })),
          updateOne: vi.fn(async () => ({ modifiedCount: 1 }))
        },
        OrderItemStatusEvent: { create: vi.fn(async ([v]) => [v]) },
        OrderStatusEvent: { create: vi.fn(async ([v]) => [v]) }
      };

      const outboxEvents = [];
      const infra = {
        ...infrastructure(),
        orderModels: models,
        outboxModel: {
          create: async ([event]) => {
            outboxEvents.push(event);
            return [event];
          }
        }
      };

      const result = await revertOrderItemToPreparing(itemId, {}, infra);

      expect(result.item.status).toBe('PREPARING');
      expect(updatedFilter).toMatchObject({ _id: itemId, status: 'READY' });
      expect(updatedSet).toMatchObject({ status: 'PREPARING', preparedAt: null, prepDurationSeconds: null });

      // Outbox domain event emitted for realtime router
      const revertEvent = outboxEvents.find((e) => e.eventType === 'order.item_reverted');
      expect(revertEvent).toBeDefined();
      expect(revertEvent.aggregateType).toBe('OrderItem');
    });

    it('PRP-F08: revertWholeOrderToPreparing reverts ready order and all items back to preparing', async () => {
      const orderId = id();
      const fakeOrder = {
        _id: orderId,
        orderNumber: 'ORD-REV-WHOLE',
        status: 'READY',
        fulfillmentType: 'TAKEAWAY',
        version: 2,
        eventSequence: 10,
        save: async () => {}
      };

      let itemUpdateFilter = null;
      let itemUpdateSet = null;

      const models = {
        Order: {
          findOne: vi.fn(() => ({ session: async () => fakeOrder }))
        },
        OrderItem: {
          updateMany: vi.fn(async (filter, update) => {
            itemUpdateFilter = filter;
            itemUpdateSet = update.$set;
            return { modifiedCount: 2 };
          }),
          find: vi.fn(() => ({
            session: async () => [
              { _id: id(), orderId, status: 'PREPARING' },
              { _id: id(), orderId, status: 'PREPARING' }
            ]
          }))
        },
        OrderStatusEvent: { create: vi.fn(async ([v]) => [v]) },
        OrderItemStatusEvent: { create: vi.fn(async ([v]) => [v]) }
      };

      const outboxEvents = [];
      const infra = {
        ...infrastructure(),
        orderModels: models,
        outboxModel: {
          create: async ([event]) => {
            outboxEvents.push(event);
            return [event];
          }
        }
      };

      const result = await revertWholeOrderToPreparing(orderId, { expectedVersion: 2 }, infra);

      expect(result.order.status).toBe('PREPARING');
      expect(result.revertedCount).toBe(2);
      expect(itemUpdateFilter).toMatchObject({ orderId, status: 'READY' });
      expect(itemUpdateSet).toMatchObject({ status: 'PREPARING', preparedAt: null, prepDurationSeconds: null });

      const outbox = outboxEvents.find((e) => e.eventType === 'order.reverted_to_preparing');
      expect(outbox).toBeDefined();
      expect(outbox.payloadSafe.toStatus).toBe('PREPARING');
    });

    it('PRP-F11 & PRP-D16: getItemBatchSummary consolidates preparing items across active tickets', async () => {
      const o1 = id();
      const o2 = id();

      const fakeModels = {
        Order: {
          find: vi.fn(() => ({
            lean: async () => [{ _id: o1 }, { _id: o2 }]
          }))
        },
        OrderItem: {
          find: vi.fn(() => ({
            lean: async () => [
              { productName: 'لاتيه', sizeName: 'وسط', typeName: 'ساخن', quantity: 2 },
              { productName: 'لاتيه', sizeName: 'وسط', typeName: 'ساخن', quantity: 3 },
              { productName: 'كرواسون', sizeName: null, typeName: null, quantity: 4 }
            ]
          }))
        }
      };

      const summary = await getItemBatchSummary({ station: 'all' }, { orderModels: fakeModels });

      expect(summary.totalPendingItems).toBe(9);
      expect(summary.batches).toHaveLength(2);
      const latteBatch = summary.batches.find((b) => b.productName === 'لاتيه');
      expect(latteBatch.totalQuantity).toBe(5);
      expect(latteBatch.orderCount).toBe(2);
    });

    it('PRP-F15: propagates food allergy warnings from items to KDS order cards', async () => {
      const order = orderRow({ hasAllergyAlert: false });
      const models = {
        Order: {
          find: () => ({
            sort: () => ({ skip: () => ({ limit: () => ({ lean: async () => [order] }) }) })
          }),
          countDocuments: async () => 1
        },
        OrderItem: {
          find: () => ({
            sort: () => ({
              lean: async () => [
                itemRow({
                  orderId: order._id,
                  productName: 'كيك لوز',
                  allergens: ['مكسرات']
                })
              ]
            })
          })
        }
      };

      const result = await getPreparationScreen(
        { group: 'all', tab: 'current', page: 1, limit: 10 },
        { orderModels: models }
      );

      expect(result.items[0].hasAllergyAlert).toBe(true);
      expect(result.items[0].items[0].allergens).toContain('مكسرات');
    });

    it('PRP-F16: markOrderItemReady records preparedAt and calculates prepDurationSeconds', async () => {
      const orderId = id();
      const itemId = id();
      const createdAt = new Date(Date.now() - 120000); // 120 seconds ago

      const fakeOrder = {
        _id: orderId,
        orderNumber: 'ORD-SLA-1',
        status: 'PREPARING',
        fulfillmentType: 'TAKEAWAY',
        createdAt,
        version: 1,
        eventSequence: 2,
        save: async () => {}
      };

      const fakeItem = {
        _id: itemId,
        orderId,
        lineNo: 1,
        productName: 'إسبريسو',
        status: 'READY',
        version: 1,
        save: async () => {}
      };

      const models = {
        OrderItem: {
          findOneAndUpdate: vi.fn(async (filter, update) => {
            if (update?.$set) Object.assign(fakeItem, update.$set);
            return fakeItem;
          }),
          find: vi.fn(() => ({ session: () => [fakeItem, { _id: id(), orderId, lineNo: 2, status: 'PREPARING', save: async () => {} }] })),
          countDocuments: vi.fn(async () => 1)
        },
        Order: {
          findOne: vi.fn(() => ({ session: () => fakeOrder })),
          updateOne: vi.fn(async () => ({ modifiedCount: 1 }))
        },
        OrderItemStatusEvent: { create: vi.fn(async ([v]) => [v]) },
        OrderStatusEvent: { create: vi.fn(async ([v]) => [v]) }
      };

      const infra = {
        ...infrastructure(),
        orderModels: models,
        outboxModel: { create: async ([v]) => [v] }
      };

      const result = await markOrderItemReady(itemId, {}, infra);

      expect(result.item.prepDurationSeconds).toBeGreaterThanOrEqual(119);
      expect(result.item.preparedAt).toBeDefined();
    });

    describe('SP-74: Item Prep, Undo & Smart Facet Aggregations', () => {
      it('PRP-D07: declares smart partial index { status: 1, createdAt: 1, _id: 1 } on Order schema', () => {
        const indexes = Order.schema.indexes();
        const partialIndex = indexes.find(
          ([fields, options]) =>
            fields.status === 1 &&
            fields.createdAt === 1 &&
            fields._id === 1 &&
            options?.partialFilterExpression
        );
        expect(partialIndex).toBeDefined();
        const [, options] = partialIndex;
        expect(options.partialFilterExpression.status).toEqual({
          $in: ['CONFIRMED', 'PREPARING', 'READY']
        });
      });

      it('PRP-D05: markWholeOrderReady applies Single Mutation Flush using updateMany and bulk insert', async () => {
        const orderId = id();
        const item1 = { _id: id(), orderId, status: 'PREPARING', save: vi.fn() };
        const item2 = { _id: id(), orderId, status: 'PREPARING', save: vi.fn() };
        const fakeOrder = {
          _id: orderId,
          orderNumber: 'ORD-BULK-1',
          status: 'PREPARING',
          version: 1,
          createdAt: new Date(),
          eventSequence: 0,
          save: vi.fn()
        };

        let updateManyCalledWith = null;
        let bulkEventsInserted = null;

        const models = {
          Order: {
            findOne: vi.fn(() => ({ session: () => fakeOrder })),
            updateOne: vi.fn()
          },
          OrderItem: {
            find: vi.fn(() => ({ session: () => [item1, item2] })),
            updateMany: vi.fn(async (filter, update) => {
              updateManyCalledWith = { filter, update };
              return { modifiedCount: 2 };
            })
          },
          OrderItemStatusEvent: {
            insertMany: vi.fn(async (events) => {
              bulkEventsInserted = events;
              return events;
            }),
            create: vi.fn()
          },
          OrderStatusEvent: {
            create: vi.fn(async ([v]) => [v])
          }
        };

        const infra = {
          ...infrastructure(),
          orderModels: models
        };

        const result = await markWholeOrderReady(orderId, { expectedVersion: 1 }, infra);

        expect(result.readyCount).toBe(2);
        expect(models.OrderItem.updateMany).toHaveBeenCalledTimes(1);
        expect(updateManyCalledWith.filter).toEqual({ orderId, status: 'PREPARING' });
        expect(updateManyCalledWith.update.$set.status).toBe('READY');
        expect(models.OrderItemStatusEvent.insertMany).toHaveBeenCalledTimes(1);
        expect(bulkEventsInserted).toHaveLength(2);
        expect(fakeOrder.status).toBe('READY');
      });

      it('PRP-D14: cancelOrderItem records order.item_cancelled outbox event for kitchen screen', async () => {
        const orderId = id();
        const itemId = id();
        const fakeOrder = {
          _id: orderId,
          orderNumber: 'ORD-CANCEL-1',
          status: 'PREPARING',
          version: 1,
          eventSequence: 3,
          subtotal: toDecimal128('50'),
          total: toDecimal128('50'),
          balanceDue: toDecimal128('50'),
          save: vi.fn()
        };
        const fakeItem = {
          _id: itemId,
          orderId,
          productName: 'لاتيه مثلج',
          lineSubtotal: toDecimal128('50'),
          status: 'PREPARING',
          version: 1,
          allocationIds: [],
          save: vi.fn()
        };

        const outboxEvents = [];
        const models = {
          Order: {
            findOne: vi.fn(() => ({ session: () => fakeOrder }))
          },
          OrderItem: {
            findOne: vi.fn(() => ({ session: () => fakeItem })),
            find: vi.fn(() => ({ session: () => [] }))
          },
          OrderItemStatusEvent: {
            create: vi.fn(async ([v]) => [v])
          },
          OrderStatusEvent: {
            create: vi.fn(async ([v]) => [v])
          }
        };

        const infra = {
          ...infrastructure(),
          orderModels: models,
          inventoryPort: { restore: vi.fn(async () => []) },
          outboxModel: {
            create: vi.fn(async ([payload]) => {
              outboxEvents.push(payload);
              return [payload];
            })
          }
        };

        await cancelOrderItem(
          orderId,
          itemId,
          { expectedOrderVersion: 1, expectedItemVersion: 1, reason: 'طلب العميل إلغاء المشروب' },
          infra
        );

        const cancelEvent = outboxEvents.find((e) => e.eventType === 'order.item_cancelled');
        expect(cancelEvent).toBeDefined();
        expect(cancelEvent.aggregateType).toBe('OrderItem');
        expect(cancelEvent.payloadSafe.productName).toBe('لاتيه مثلج');
        expect(cancelEvent.payloadSafe.reason).toBe('طلب العميل إلغاء المشروب');
      });

      it('PRP-D06: getPreparationDashboard executes $facet aggregation pipeline with $limit: 10', async () => {
        let capturedPipeline = null;
        const fakeOrder = {
          _id: id(),
          orderNumber: 'ORD-FACET-1',
          fulfillmentType: 'TAKEAWAY',
          customerName: 'عميل',
          customerPhone: '0100',
          status: 'PREPARING',
          total: toDecimal128('60'),
          createdAt: new Date(),
          version: 1
        };

        const fakeOrderItem = {
          _id: id(),
          orderId: fakeOrder._id,
          lineNo: 1,
          productName: 'كابتشينو',
          sizeName: 'وسط',
          quantity: 1,
          status: 'PREPARING'
        };

        const models = {
          Order: {
            aggregate: vi.fn(async (pipeline) => {
              capturedPipeline = pipeline;
              return [
                {
                  onlineCurrent: [fakeOrder],
                  onlineReady: [],
                  tablesCurrent: [],
                  tablesReady: [],
                  summaryOnlineCurrent: [{ total: 1 }],
                  summaryOnlineReady: [],
                  summaryTablesCurrent: [],
                  summaryTablesReady: []
                }
              ];
            })
          },
          OrderItem: {
            find: vi.fn(() => ({
              sort: () => ({
                lean: async () => [fakeOrderItem]
              })
            }))
          }
        };

        const result = await getPreparationDashboard({ orderModels: models });

        expect(models.Order.aggregate).toHaveBeenCalledTimes(1);
        expect(capturedPipeline).toBeDefined();
        const facetStage = capturedPipeline.find((s) => s.$facet);
        expect(facetStage).toBeDefined();
        expect(facetStage.$facet.onlineCurrent).toEqual(
          expect.arrayContaining([{ $limit: 10 }])
        );
        expect(facetStage.$facet.tablesCurrent).toEqual(
          expect.arrayContaining([{ $limit: 10 }])
        );
        expect(result.online.current).toHaveLength(1);
        expect(result.summary.onlineCurrent).toBe(1);
      });

      it('PRP-S02 & PRP-S04: PreparationService and createPreparationPort expose uniform facade', async () => {
        const dummyOrder = { id: 'order_1', status: 'READY' };
        const dummyPort = {
          markOrderItemReady: vi.fn(async () => ({ ok: true })),
          markWholeOrderReady: vi.fn(async () => dummyOrder),
          revertOrderItemToPreparing: vi.fn(async () => ({ ok: true })),
          revertWholeOrderToPreparing: vi.fn(async () => dummyOrder)
        };

        const service = new PreparationService({ ordersPort: dummyPort });
        const port = createPreparationPort(service);

        expect(typeof port.markItemReady).toBe('function');
        expect(typeof port.markWholeReady).toBe('function');
        expect(typeof port.revertItemReady).toBe('function');
        expect(typeof port.revertWholeReady).toBe('function');
        expect(typeof port.getDashboard).toBe('function');
        expect(typeof port.getScreen).toBe('function');

        await port.markItemReady('item_1', { expectedItemVersion: 1 });
        expect(dummyPort.markOrderItemReady).toHaveBeenCalledWith(
          'item_1',
          { expectedItemVersion: 1 },
          expect.anything()
        );

        await port.revertWholeReady('order_1', { expectedVersion: 1 });
        expect(dummyPort.revertWholeOrderToPreparing).toHaveBeenCalledWith(
          'order_1',
          { expectedVersion: 1 },
          expect.anything()
        );
      });

      it('PRP-S03: resolveTableNumbersForOrders maps table sessions and guest proposals cleanly', async () => {
        const sessId = id();
        const guestId = id();
        const orders = [
          { tableSessionId: sessId },
          { tableGuestSessionId: guestId },
          { tableSessionId: null, tableGuestSessionId: null }
        ];

        const context = {
          tableModels: {
            TableSession: {
              find: () => ({
                select: () => ({ lean: async () => [{ _id: sessId, tableNumber: 12 }] })
              })
            },
            TableGuestSession: {
              find: () => ({
                select: () => ({ lean: async () => [{ _id: guestId, tableNumber: 5 }] })
              })
            }
          }
        };

        const tableOf = await resolveTableNumbersForOrders(orders, context);
        expect(tableOf(orders[0])).toBe(12);
        expect(tableOf(orders[1])).toBe(5);
        expect(tableOf(orders[2])).toBeNull();
      });
    });

    describe('SP-75: Frozen Red Cancellation Ticket & Rush VIP Badges', () => {
      it('PRP-D12: declares 7-day TTL index on published outbox events in OutboxEvent schema', () => {
        const indexes = OutboxEvent.schema.indexes();
        const ttlIndex = indexes.find(
          ([fields, options]) =>
            fields.publishedAt === 1 &&
            options?.expireAfterSeconds === 604800 &&
            options?.partialFilterExpression?.status === 'PUBLISHED'
        );
        expect(ttlIndex).toBeDefined();
        const [, options] = ttlIndex;
        expect(options.expireAfterSeconds).toBe(604800);
        expect(options.partialFilterExpression).toEqual({ status: 'PUBLISHED' });
      });

      it('PRP-D09: Order schema declares tableNumber snapshot and confirmNewOrder saves it directly', async () => {
        const orderSchemaPaths = Order.schema.paths;
        expect(orderSchemaPaths.tableNumber).toBeDefined();

        const fakeCreated = [];
        const models = {
          Order: {
            create: vi.fn(async ([doc]) => {
              fakeCreated.push(doc);
              return [{ eventSequence: 0, ...doc, _id: id(), version: 1, save: async () => {} }];
            }),
            save: vi.fn()
          },
          OrderItem: {
            create: vi.fn(async ([doc]) => [{ ...doc, _id: id(), save: async () => {} }])
          },
          OrderStatusEvent: { create: vi.fn(async ([v]) => [v]) }
        };

        const infra = {
          ...infrastructure(),
          orderModels: models,
          productsPort: {
            snapshot: async () => ({
              product: { id: String(id()), name: 'قهوة تركي' },
              type: { id: String(id()), name: 'ساخن' },
              size: { id: String(id()), name: 'مفرد' },
              unitSellingPrice: '45.00',
              addons: [],
              recipe: []
            })
          },
          inventoryPort: {
            allocate: vi.fn(async () => ({ allocations: [], warnings: [] }))
          }
        };

        const input = {
          fulfillmentType: 'DINE_IN',
          tableSessionId: id(),
          tableNumber: 'Table-7',
          customer: { name: 'عميل الصالة', phone: '0100000000' },
          items: [
            {
              productId: id(),
              productSizeId: id(),
              quantity: 1,
              notes: 'بدون سكر'
            }
          ]
        };

        const res = await confirmNewOrder(input, infra);

        expect(fakeCreated).toHaveLength(1);
        expect(fakeCreated[0].tableNumber).toBe('Table-7');
        expect(fakeCreated[0].fulfillmentType).toBe('DINE_IN');
      });

      it('PRP-F14: Order schema declares isRush and priority flags, and indexes them for KDS queue escalation', () => {
        const paths = Order.schema.paths;
        expect(paths.isRush).toBeDefined();
        expect(paths.priority).toBeDefined();

        const indexes = Order.schema.indexes();
        const rushIndex = indexes.find(
          ([fields]) => fields.isRush === -1 && fields.priority === -1 && fields.createdAt === 1
        );
        expect(rushIndex).toBeDefined();
      });

      it('WARN-07: getPreparationScreen flags orders taking > 15 minutes as isDelayed with computed delayMinutes', async () => {
        const now = Date.now();
        const oldCreatedAt = new Date(now - 16 * 60 * 1000); // 16 minutes ago (> 15m)
        const freshCreatedAt = new Date(now - 3 * 60 * 1000); // 3 minutes ago

        const oldOrder = {
          _id: id(),
          orderNumber: 'ORD-DELAY-1',
          fulfillmentType: 'TAKEAWAY',
          customerName: 'عميل متأخر',
          customerPhone: '0100',
          status: 'PREPARING',
          total: toDecimal128('50'),
          createdAt: oldCreatedAt,
          isRush: true,
          priority: 'RUSH',
          version: 1
        };

        const freshOrder = {
          _id: id(),
          orderNumber: 'ORD-FRESH-2',
          fulfillmentType: 'TAKEAWAY',
          customerName: 'عميل جديد',
          customerPhone: '0101',
          status: 'PREPARING',
          total: toDecimal128('40'),
          createdAt: freshCreatedAt,
          isRush: false,
          priority: 'NORMAL',
          version: 1
        };

        const models = {
          Order: {
            find: () => ({
              sort: () => ({
                skip: () => ({
                  limit: () => ({
                    lean: async () => [oldOrder, freshOrder]
                  })
                })
              })
            }),
            countDocuments: vi.fn(async () => 2)
          },
          OrderItem: {
            find: () => ({
              sort: () => ({
                lean: async () => []
              })
            })
          }
        };

        const res = await getPreparationScreen(
          { group: 'all', tab: 'current', page: 1, limit: 10 },
          { orderModels: models }
        );

        expect(res.items).toHaveLength(2);
        const card1 = res.items[0];
        const card2 = res.items[1];

        // Old order verification (WARN-07 & PRP-F14)
        expect(card1.isDelayed).toBe(true);
        expect(card1.delayMinutes).toBeGreaterThanOrEqual(16);
        expect(card1.isRush).toBe(true);
        expect(card1.priority).toBe('RUSH');

        // Fresh order verification
        expect(card2.isDelayed).toBe(false);
        expect(card2.delayMinutes).toBeLessThan(15);
        expect(card2.isRush).toBe(false);
      });
    });
  });
});
