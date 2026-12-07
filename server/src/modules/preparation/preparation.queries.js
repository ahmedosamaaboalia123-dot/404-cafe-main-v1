import { buildPageMeta, buildSkipLimit, parsePage } from '../../platform/database/pagination.js';
import { toApiString } from '../../platform/database/decimal.js';
import { ApiError } from '../../platform/http/api-error.js';
import { Order, OrderItem } from '../orders/order.models.js';
import { resolveTableNumbersForOrders as defaultResolveTableNumbers } from '../tables/tables.public-service.js';

const CURRENT_STATUSES = ['CONFIRMED', 'PREPARING'];

/**
 * PRP-S03: A DINE_IN order only stores session ids. Table number is resolved
 * cleanly across hexagonal boundaries via tablesPort / tables.public-service without
 * leaking raw TableSession or TableGuestSession models into the preparation module.
 */
async function resolveTableNumbers(orders, context = {}) {
  const resolver =
    context.tablesPort?.resolveTableNumbersForOrders ??
    context.tablesPort?.resolveTableNumbers ??
    defaultResolveTableNumbers;
  return resolver(orders, context);
}

const cardItemDto = (item) => ({
  id: String(item._id),
  productName: item.productName,
  typeName: item.typeName ?? null,
  sizeName: item.sizeName,
  quantity: item.quantity,
  roundNumber: item.roundNumber ?? 1,
  notes: item.notes ?? null,
  status: item.status,
  addonNames: Array.isArray(item.addonNames) ? item.addonNames : [],
  allergens: Array.isArray(item.allergens) ? item.allergens : [],
  hasAllergyAlert: Boolean(item.hasAllergyAlert || (item.allergens && item.allergens.length > 0)),
  preparedAt: item.preparedAt ?? null,
  prepDurationSeconds: item.prepDurationSeconds ?? null
});

const detailItemDto = (item) => ({
  id: String(item._id),
  productName: item.productName,
  typeName: item.typeName,
  sizeName: item.sizeName,
  quantity: item.quantity,
  roundNumber: item.roundNumber ?? 1,
  notes: item.notes ?? null,
  status: item.status,
  addonNames: Array.isArray(item.addonNames) ? item.addonNames : [],
  allergens: Array.isArray(item.allergens) ? item.allergens : [],
  hasAllergyAlert: Boolean(item.hasAllergyAlert || (item.allergens && item.allergens.length > 0)),
  preparedAt: item.preparedAt ?? null,
  prepDurationSeconds: item.prepDurationSeconds ?? null,
  recipeSnapshot: (item.recipeSnapshot ?? []).map((ingredient) => ({
    materialId: String(ingredient.materialId),
    quantitySmall: toApiString(ingredient.quantitySmall),
    materialName: ingredient.materialName,
    unitName: ingredient.unitName
  })),
  version: item.version ?? 0
});

// PRP-F06: Station classification helper for station-directed KDS queues
const KITCHEN_KEYWORDS = ['ساندوتش', 'وجبة', 'برجر', 'فراخ', 'لحم', 'بيتزا', 'مكرونة', 'شوربة', 'بطاطس', 'أكل', 'طعام'];
const BAKERY_KEYWORDS = ['كيك', 'تشيز', 'دونات', 'كرواسون', 'سينابون', 'كوكيز', 'تورتة', 'حلويات', 'وافل', 'بان كيك'];

function matchesStation(item, station) {
  if (!station || station === 'all') return true;
  const target = `${item.productName || ''} ${item.typeName || ''}`.toLowerCase();
  const isBakery = BAKERY_KEYWORDS.some((kw) => target.includes(kw));
  const isKitchen = KITCHEN_KEYWORDS.some((kw) => target.includes(kw));
  if (station === 'bakery') return isBakery;
  if (station === 'kitchen') return isKitchen;
  if (station === 'barista') return !isKitchen && !isBakery; // default drinks / coffee to barista
  return true;
}

// PRP-S18: In-memory station health registry for KDS heartbeat telemetry
const stationHeartbeats = new Map();

export function recordStationHeartbeat(stationId, info = {}) {
  const now = Date.now();
  stationHeartbeats.set(String(stationId || 'default'), {
    station: String(stationId || 'default'),
    stationName: info.stationName || stationId || 'محطة التحضير',
    lastSeen: now,
    lastSeenIso: new Date(now).toISOString(),
    ip: info.ip || null,
    meta: info.meta || {}
  });
}

export function getStationsHealth() {
  const now = Date.now();
  const list = [];
  for (const [station, record] of stationHeartbeats.entries()) {
    const diffMs = now - record.lastSeen;
    const status = diffMs < 90_000 ? 'ONLINE' : diffMs < 180_000 ? 'STALE' : 'OFFLINE';
    list.push({
      station,
      stationName: record.stationName,
      lastSeen: record.lastSeenIso,
      diffSeconds: Math.round(diffMs / 1000),
      status,
      isOnline: status === 'ONLINE'
    });
  }
  return {
    stations: list,
    onlineCount: list.filter((s) => s.isOnline).length,
    totalCount: list.length
  };
}

const applySelect = (q, projection) => (typeof q?.select === 'function' ? q.select(projection) : q);

/**
 * PRP-D02: Atomic single-trip facet query pipeline replacing 4 distinct count/find queries
 */
export async function executeKdsScreenFacetQuery(models, { fulfillmentType, status, skip, limit }) {
  if (typeof models.Order.aggregate === 'function') {
    try {
      const [facetResult] = await models.Order.aggregate([
        {
          $facet: {
            rows: [
              { $match: { fulfillmentType, status } },
              { $sort: { isRush: -1, priority: -1, createdAt: 1, _id: 1 } },
              { $skip: skip },
              { $limit: limit },
              {
                $project: {
                  _id: 1,
                  orderNumber: 1,
                  fulfillmentType: 1,
                  customerName: 1,
                  customerPhone: 1,
                  status: 1,
                  total: 1,
                  createdAt: 1,
                  version: 1,
                  tableSessionId: 1,
                  tableGuestSessionId: 1,
                  tableNumber: 1,
                  isRush: 1,
                  priority: 1
                }
              }
            ],
            totalItems: [{ $match: { fulfillmentType, status } }, { $count: 'count' }],
            currentCount: [
              { $match: { fulfillmentType, status: { $in: CURRENT_STATUSES } } },
              { $count: 'count' }
            ],
            readyCount: [{ $match: { fulfillmentType, status: 'READY' } }, { $count: 'count' }]
          }
        }
      ]);
      if (facetResult && Array.isArray(facetResult.rows)) {
        return [
          facetResult.rows,
          facetResult.totalItems[0]?.count ?? 0,
          facetResult.currentCount[0]?.count ?? 0,
          facetResult.readyCount[0]?.count ?? 0
        ];
      }
    } catch {
      // Fall through to driver fallback
    }
  }

  // Transparent fallback for simple driver mocks
  return Promise.all([
    applySelect(
      models.Order.find({ fulfillmentType, status }),
      '_id orderNumber fulfillmentType customerName customerPhone status total createdAt version tableSessionId tableGuestSessionId tableNumber isRush priority'
    )
      .sort({ isRush: -1, createdAt: 1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    models.Order.countDocuments({ fulfillmentType, status }),
    models.Order.countDocuments({ fulfillmentType, status: { $in: CURRENT_STATUSES } }),
    models.Order.countDocuments({ fulfillmentType, status: 'READY' })
  ]);
}

export async function getPreparationScreen(filters = {}, context = {}) {
  const models = context.orderModels ?? { Order, OrderItem };
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const fulfillmentType =
    filters.group === 'tables'
      ? 'DINE_IN'
      : filters.group === 'all'
        ? { $in: ['TAKEAWAY', 'DELIVERY', 'DINE_IN'] }
        : { $in: ['TAKEAWAY', 'DELIVERY'] };
  const status = filters.tab === 'ready' ? 'READY' : { $in: CURRENT_STATUSES };
  
  // PRP-D02: Atomic single pipeline execution
  const [rows, totalItems, currentCount, readyCount] = await executeKdsScreenFacetQuery(models, {
    fulfillmentType,
    status,
    skip,
    limit
  });
  const allItems = rows.length
    ? await applySelect(
        models.OrderItem.find({ orderId: { $in: rows.map((order) => order._id) } }),
        '_id orderId lineNo productId typeName productName sizeName quantity status roundNumber notes addonNames allergens hasAllergyAlert preparedAt prepDurationSeconds'
      )
        .sort({ lineNo: 1, _id: 1 })
        .lean()
    : [];
  const tableNumberOf = await resolveTableNumbers(rows, context);
  const cards = rows
    .map((order) => {
      const items = allItems.filter((item) => String(item.orderId) === String(order._id));
      const active = items.filter(
        (item) => item.status !== 'CANCELLED' && matchesStation(item, filters.station)
      );
      // If filtering by specific station and order has no items for this station, skip card
      if (filters.station && filters.station !== 'all' && active.length === 0) {
        return null;
      }
      // WARN-07: Track orders taking > 15 minutes in preparation queue
      const delayMinutes = order.createdAt
        ? Math.max(0, Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 60000))
        : 0;
      const isDelayed = order.status !== 'READY' && delayMinutes >= 15;

      return {
        id: String(order._id),
        orderNumber: order.orderNumber,
        fulfillmentType: order.fulfillmentType,
        // PRP-D09: Direct table number snapshot with fallback to session resolver (O(1))
        tableNumber: order.fulfillmentType === 'DINE_IN' ? (order.tableNumber ?? tableNumberOf(order)) : null,
        customer: { name: order.customerName, phone: order.customerPhone },
        total: toApiString(order.total),
        status: order.status,
        // PRP-F14: Rush / VIP priority flags
        isRush: Boolean(order.isRush || order.priority === 'RUSH' || order.priority === 'VIP'),
        priority: order.priority ?? (order.isRush ? 'RUSH' : 'NORMAL'),
        // WARN-07: Preparation delay alert
        isDelayed,
        delayMinutes,
        items: active.map(cardItemDto),
        progress: {
          ready: active.filter((item) => item.status === 'READY').length,
          total: active.length
        },
        hasAllergyAlert: Boolean(
          order.hasAllergyAlert ||
            active.some((it) => it.hasAllergyAlert || (it.allergens && it.allergens.length > 0))
        ),
        allergyNotes: order.allergyNotes ?? null,
        preparedAt: order.preparedAt ?? null,
        prepDurationSeconds: order.prepDurationSeconds ?? null,
        createdAt: order.createdAt,
        version: order.version ?? 0
      };
    })
    .filter(Boolean);
  return {
    summary: { current: currentCount, ready: readyCount },
    items: cards,
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { createdAt: 1 } })
  };
}

export async function getPreparationDashboard(context = {}) {
  const models = context.orderModels ?? { Order, OrderItem };

  // PRP-D06: Facet aggregation with DB-level $limit: 10 to keep RAM footprint O(1)
  if (typeof models.Order.aggregate === 'function') {
    const facetRows = await models.Order.aggregate([
      {
        $match: {
          status: { $in: [...CURRENT_STATUSES, 'READY'] }
        }
      },
      {
        $sort: { createdAt: 1, _id: 1 }
      },
      {
        $facet: {
          onlineCurrent: [
            { $match: { fulfillmentType: { $ne: 'DINE_IN' }, status: { $in: CURRENT_STATUSES } } },
            { $limit: 10 }
          ],
          onlineReady: [
            { $match: { fulfillmentType: { $ne: 'DINE_IN' }, status: 'READY' } },
            { $limit: 10 }
          ],
          tablesCurrent: [
            { $match: { fulfillmentType: 'DINE_IN', status: { $in: CURRENT_STATUSES } } },
            { $limit: 10 }
          ],
          tablesReady: [
            { $match: { fulfillmentType: 'DINE_IN', status: 'READY' } },
            { $limit: 10 }
          ],
          summaryOnlineCurrent: [
            { $match: { fulfillmentType: { $ne: 'DINE_IN' }, status: { $in: CURRENT_STATUSES } } },
            { $count: 'total' }
          ],
          summaryOnlineReady: [
            { $match: { fulfillmentType: { $ne: 'DINE_IN' }, status: 'READY' } },
            { $count: 'total' }
          ],
          summaryTablesCurrent: [
            { $match: { fulfillmentType: 'DINE_IN', status: { $in: CURRENT_STATUSES } } },
            { $count: 'total' }
          ],
          summaryTablesReady: [
            { $match: { fulfillmentType: 'DINE_IN', status: 'READY' } },
            { $count: 'total' }
          ]
        }
      }
    ]);

    const facetResult = Array.isArray(facetRows) ? facetRows[0] : facetRows;
    if (facetResult) {
      const onlineCurrent = facetResult.onlineCurrent || [];
      const onlineReady = facetResult.onlineReady || [];
      const tablesCurrent = facetResult.tablesCurrent || [];
      const tablesReady = facetResult.tablesReady || [];

      const selected = [...onlineCurrent, ...onlineReady, ...tablesCurrent, ...tablesReady];
      const items = selected.length
        ? await applySelect(
            models.OrderItem.find({ orderId: { $in: selected.map((order) => order._id) } }),
            '_id orderId lineNo productId typeName productName sizeName quantity status roundNumber notes'
          )
            .sort({ lineNo: 1, _id: 1 })
            .lean()
        : [];

      const card = (order) => {
        const active = items.filter(
          (item) => String(item.orderId) === String(order._id) && item.status !== 'CANCELLED'
        );
        const delayMinutes = order.createdAt
          ? Math.max(0, Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 60000))
          : 0;
        const isDelayed = order.status !== 'READY' && delayMinutes >= 15;
        return {
          id: String(order._id),
          orderNumber: order.orderNumber,
          fulfillmentType: order.fulfillmentType,
          tableNumber: order.fulfillmentType === 'DINE_IN' ? (order.tableNumber ?? null) : null,
          customer: { name: order.customerName, phone: order.customerPhone },
          total: toApiString(order.total),
          status: order.status,
          isRush: Boolean(order.isRush || order.priority === 'RUSH' || order.priority === 'VIP'),
          priority: order.priority ?? (order.isRush ? 'RUSH' : 'NORMAL'),
          isDelayed,
          delayMinutes,
          items: active.map(cardItemDto),
          progress: {
            ready: active.filter((item) => item.status === 'READY').length,
            total: active.length
          },
          createdAt: order.createdAt,
          version: order.version ?? 0
        };
      };

      return {
        online: { current: onlineCurrent.map(card), ready: onlineReady.map(card) },
        tables: { current: tablesCurrent.map(card), ready: tablesReady.map(card) },
        summary: {
          onlineCurrent: facetResult.summaryOnlineCurrent?.[0]?.total ?? 0,
          onlineReady: facetResult.summaryOnlineReady?.[0]?.total ?? 0,
          tablesCurrent: facetResult.summaryTablesCurrent?.[0]?.total ?? 0,
          tablesReady: facetResult.summaryTablesReady?.[0]?.total ?? 0
        }
      };
    }
  }

  // Fallback for mock environments lacking aggregate support
  const orders = await applySelect(
    models.Order.find({
      status: { $in: [...CURRENT_STATUSES, 'READY'] }
    }),
    '_id orderNumber fulfillmentType customerName customerPhone status total createdAt version tableSessionId tableGuestSessionId tableNumber isRush priority'
  )
    .sort({ isRush: -1, createdAt: 1, _id: 1 })
    .lean();
  const limited = orders.reduce((result, order) => {
    const group = order.fulfillmentType === 'DINE_IN' ? 'tables' : 'online';
    const tab = order.status === 'READY' ? 'ready' : 'current';
    const key = `${group}.${tab}`;
    if ((result[key] ?? []).length < 10) (result[key] ??= []).push(order);
    return result;
  }, {});
  const selected = Object.values(limited).flat();
  const items = selected.length
    ? await applySelect(
        models.OrderItem.find({ orderId: { $in: selected.map((order) => order._id) } }),
        '_id orderId lineNo productId typeName productName sizeName quantity status roundNumber notes'
      )
        .sort({ lineNo: 1, _id: 1 })
        .lean()
    : [];
  const card = (order) => {
    const active = items.filter(
      (item) => String(item.orderId) === String(order._id) && item.status !== 'CANCELLED'
    );
    return {
      id: String(order._id),
      orderNumber: order.orderNumber,
      fulfillmentType: order.fulfillmentType,
      customer: { name: order.customerName, phone: order.customerPhone },
      total: toApiString(order.total),
      status: order.status,
      items: active.map(cardItemDto),
      progress: {
        ready: active.filter((item) => item.status === 'READY').length,
        total: active.length
      },
      createdAt: order.createdAt,
      version: order.version ?? 0
    };
  };
  const section = (key) => (limited[key] ?? []).map(card);
  return {
    online: { current: section('online.current'), ready: section('online.ready') },
    tables: { current: section('tables.current'), ready: section('tables.ready') },
    summary: {
      onlineCurrent: orders.filter((o) => o.fulfillmentType !== 'DINE_IN' && o.status !== 'READY')
        .length,
      onlineReady: orders.filter((o) => o.fulfillmentType !== 'DINE_IN' && o.status === 'READY')
        .length,
      tablesCurrent: orders.filter((o) => o.fulfillmentType === 'DINE_IN' && o.status !== 'READY')
        .length,
      tablesReady: orders.filter((o) => o.fulfillmentType === 'DINE_IN' && o.status === 'READY')
        .length
    }
  };
}

export async function getPreparationOrderDetails(id, context = {}) {
  const models = context.orderModels ?? { Order, OrderItem };
  const order = await models.Order.findById(id).lean();
  if (!order)
    throw new ApiError({ code: 'ORDER_NOT_FOUND', status: 404, messageAr: 'الطلب غير موجود' });
  const [items, tableNumberOf] = await Promise.all([
    applySelect(
      models.OrderItem.find({ orderId: order._id }),
      '_id orderId lineNo productId typeName productName sizeName quantity notes status recipeSnapshot version roundNumber'
    )
      .sort({ lineNo: 1, _id: 1 })
      .lean(),
    resolveTableNumbers([order], context)
  ]);
  const active = items.filter((item) => item.status !== 'CANCELLED');
  const delayMinutes = order.createdAt
    ? Math.max(0, Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 60000))
    : 0;
  const isDelayed = order.status !== 'READY' && delayMinutes >= 15;
  return {
    order: {
      id: String(order._id),
      orderNumber: order.orderNumber,
      fulfillmentType: order.fulfillmentType,
      tableNumber: order.fulfillmentType === 'DINE_IN' ? (order.tableNumber ?? tableNumberOf(order)) : null,
      customer: { name: order.customerName, phone: order.customerPhone },
      status: order.status,
      isRush: Boolean(order.isRush || order.priority === 'RUSH' || order.priority === 'VIP'),
      priority: order.priority ?? (order.isRush ? 'RUSH' : 'NORMAL'),
      isDelayed,
      delayMinutes,
      version: order.version ?? 0
    },
    items: active.map(detailItemDto),
    progress: {
      ready: active.filter((item) => item.status === 'READY').length,
      total: active.length
    },
    version: order.version ?? 0
  };
}

/**
 * PRP-S14: Event Sequence Delta Sync for KDS reconnect catchup
 */
export async function getPreparationDeltaUpdates(sinceSequence = 0, context = {}) {
  const models = context.orderModels ?? { Order, OrderItem };
  const seq = Math.max(0, Number(sinceSequence) || 0);

  const orders = await applySelect(
    models.Order.find({
      status: { $in: [...CURRENT_STATUSES, 'READY'] },
      eventSequence: { $gt: seq }
    }),
    '_id orderNumber fulfillmentType customerName customerPhone status total createdAt version eventSequence tableSessionId tableGuestSessionId'
  )
    .sort({ eventSequence: 1 })
    .limit(50)
    .lean();

  const ids = orders.map((o) => o._id);
  const items = ids.length
    ? await applySelect(
        models.OrderItem.find({ orderId: { $in: ids } }),
        '_id orderId lineNo productId typeName productName sizeName quantity status roundNumber notes'
      )
        .sort({ lineNo: 1, _id: 1 })
        .lean()
    : [];

  const tableNumberOf = await resolveTableNumbers(orders, context);

  return {
    sinceSequence: seq,
    latestSequence: orders.length ? Math.max(...orders.map((o) => o.eventSequence ?? 0)) : seq,
    hasMore: orders.length >= 50,
    updatedOrders: orders.map((order) => {
      const active = items.filter(
        (item) => String(item.orderId) === String(order._id) && item.status !== 'CANCELLED'
      );
      return {
        id: String(order._id),
        orderNumber: order.orderNumber,
        fulfillmentType: order.fulfillmentType,
        tableNumber: order.fulfillmentType === 'DINE_IN' ? tableNumberOf(order) : null,
        status: order.status,
        version: order.version ?? 0,
        eventSequence: order.eventSequence ?? 0,
        items: active.map(cardItemDto),
        progress: {
          ready: active.filter((item) => item.status === 'READY').length,
          total: active.length
        }
      };
    })
  };
}

/**
 * PRP-F11 & PRP-D16: Batch Item Aggregation Bar for Peak Service
 * Groups pending preparing items across all active tickets into consolidated batch totals.
 */
export async function getItemBatchSummary(filters = {}, context = {}) {
  const models = context.orderModels ?? { Order, OrderItem };
  const station = filters.station || 'all';

  // Find active orders currently in preparation
  const activeOrders = await applySelect(
    models.Order.find({ status: { $in: CURRENT_STATUSES } }),
    '_id'
  ).lean();

  const orderIds = activeOrders.map((o) => o._id);
  if (!orderIds.length) {
    return { station, totalPendingItems: 0, batches: [] };
  }

  // Load pending items
  const items = await applySelect(
    models.OrderItem.find({ orderId: { $in: orderIds }, status: 'PREPARING' }),
    'productName sizeName typeName quantity'
  ).lean();

  // Filter matching station if specified
  const filtered = items.filter((it) => matchesStation(it, station));

  // Consolidate into grouped batches
  const map = new Map();
  for (const it of filtered) {
    const key = `${it.productName || 'منتج'}|${it.sizeName || ''}|${it.typeName || ''}`;
    const existing = map.get(key) || {
      productName: it.productName,
      sizeName: it.sizeName ?? null,
      typeName: it.typeName ?? null,
      displayName: [it.productName, it.typeName, it.sizeName].filter(Boolean).join(' - '),
      totalQuantity: 0,
      orderCount: 0
    };
    existing.totalQuantity += it.quantity || 1;
    existing.orderCount += 1;
    map.set(key, existing);
  }

  const batches = [...map.values()].sort((a, b) => b.totalQuantity - a.totalQuantity).slice(0, 10);
  const totalPendingItems = batches.reduce((sum, b) => sum + b.totalQuantity, 0);

  return {
    station,
    totalPendingItems,
    batches
  };
}
