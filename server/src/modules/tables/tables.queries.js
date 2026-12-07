import { toApiString } from '../../platform/database/decimal.js';
import { ApiError } from '../../platform/http/api-error.js';
import { Order, OrderItem } from '../orders/order.models.js';
import { Table, TableSession } from './tables.models.js';
import { sessionDto, tableDto } from './tables.mapper.js';

export async function getTablesBoard(context = {}) {
  const models = context.tablesModels ?? { Table, TableSession };
  const orderModels = context.tablesOrderModels ?? { Order, OrderItem };
  const tables = await models.Table.find({}).sort({ tableNumber: 1, _id: 1 }).lean();
  const activeTableIds = tables.filter((table) => !table.outOfService).map((table) => table._id);
  const sessions = await models.TableSession.find({
    tableId: { $in: activeTableIds },
    status: { $in: ['OPEN', 'CLOSING'] }
  }).lean();
  const sessionsByTable = new Map(sessions.map((session) => [String(session.tableId), session]));
  const orderIds = sessions.map((session) => session.activeOrderId).filter(Boolean);

  let orders = [];
  if (orderIds.length && typeof orderModels.Order?.find === 'function') {
    orders = await orderModels.Order.find({ _id: { $in: orderIds } }).lean();
  }
  const ordersById = new Map(orders.map((order) => [String(order._id), order]));

  // TBL-C04: O(1) Memory Aggregation Pipeline for item progress rather than heap scanning O(M x K)
  let progressByOrder = new Map();
  if (orderIds.length) {
    if (typeof orderModels.OrderItem?.aggregate === 'function') {
      try {
        const stats = await orderModels.OrderItem.aggregate([
          { $match: { orderId: { $in: orderIds }, status: { $ne: 'CANCELLED' } } },
          {
            $group: {
              _id: '$orderId',
              total: { $sum: 1 },
              ready: { $sum: { $cond: [{ $eq: ['$status', 'READY'] }, 1, 0] } }
            }
          }
        ]);
        progressByOrder = new Map(
          stats.map((s) => [String(s._id), { ready: s.ready, total: s.total }])
        );
      } catch {
        // Fallback for mocked environments
      }
    }
    if (!progressByOrder.size && typeof orderModels.OrderItem?.find === 'function') {
      const items = await orderModels.OrderItem.find({ orderId: { $in: orderIds } }).lean();
      for (const item of items) {
        if (item.status === 'CANCELLED') continue;
        const key = String(item.orderId);
        const curr = progressByOrder.get(key) ?? { ready: 0, total: 0 };
        curr.total += 1;
        if (item.status === 'READY') curr.ready += 1;
        progressByOrder.set(key, curr);
      }
    }
  }

  const cards = tables.map((table) => {
    if (table.outOfService)
      return { ...tableDto(table), occupancy: 'OUT_OF_SERVICE', session: null, order: null };
    const session = sessionsByTable.get(String(table._id));
    if (!session) {
      const occupancy = table.isReserved ? 'RESERVED' : 'EMPTY';
      return { ...tableDto(table), occupancy, session: null, order: null };
    }
    let order = null;
    if (session.activeOrderId) {
      const full = ordersById.get(String(session.activeOrderId));
      if (full) {
        const progress = progressByOrder.get(String(full._id)) ?? { ready: 0, total: 0 };
        order = {
          id: String(full._id),
          orderNumber: full.orderNumber,
          status: full.status,
          total: full.total ? toApiString(full.total) : '0',
          progress
        };
      }
    }
    return { ...tableDto(table), occupancy: 'OCCUPIED', session: sessionDto(session), order };
  });
  const summary = {
    total: cards.length,
    empty: cards.filter((card) => card.occupancy === 'EMPTY').length,
    occupied: cards.filter((card) => card.occupancy === 'OCCUPIED').length,
    reserved: cards.filter((card) => card.occupancy === 'RESERVED').length,
    outOfService: cards.filter((card) => card.occupancy === 'OUT_OF_SERVICE').length
  };
  return { tables: cards, summary };
}

export async function getTableDetails(id, context = {}) {
  const models = context.tablesModels ?? { Table, TableSession };
  const orderModels = context.tablesOrderModels ?? { Order, OrderItem };
  const [table, session] = await Promise.all([
    models.Table.findById(id).lean(),
    models.TableSession.findOne({
      tableId: id,
      status: { $in: ['OPEN', 'CLOSING'] }
    }).lean()
  ]);
  if (!table)
    throw new ApiError({ code: 'TABLE_NOT_FOUND', status: 404, messageAr: 'الطاولة غير موجودة' });
  let order = null;
  let items = [];
  if (session?.activeOrderId) {
    const full = await orderModels.Order.findById(session.activeOrderId).lean();
    if (full) {
      order = {
        id: String(full._id),
        orderNumber: full.orderNumber,
        status: full.status,
        subtotal: full.subtotal ? toApiString(full.subtotal) : '0',
        discount: full.discount ? toApiString(full.discount) : '0',
        tax: full.tax ? toApiString(full.tax) : '0',
        total: full.total ? toApiString(full.total) : '0',
        paidAmount: full.paidAmount ? toApiString(full.paidAmount) : '0',
        balanceDue: full.balanceDue ? toApiString(full.balanceDue) : '0',
        customerName: full.customerName ?? '',
        customerPhone: full.customerPhone ?? '',
        version: full.version ?? 0
      };
      if (typeof orderModels.OrderItem?.find === 'function') {
        const query = orderModels.OrderItem.find({ orderId: session.activeOrderId });
        let rows = [];
        if (typeof query?.sort === 'function') {
          const sorted = query.sort({ lineNo: 1, _id: 1 });
          rows = typeof sorted?.lean === 'function' ? await sorted.lean() : (await sorted ?? []);
        } else if (typeof query?.lean === 'function') {
          rows = await query.lean();
        } else if (typeof query?.then === 'function') {
          rows = await query;
        } else if (Array.isArray(query)) {
          rows = query;
        }
        if (Array.isArray(rows)) {
          items = rows
            .filter((item) => item.status !== 'CANCELLED')
            .map((item) => ({
              id: String(item._id),
              lineNo: item.lineNo,
              roundNumber: item.roundNumber ?? 1,
              productId: item.productId ? String(item.productId) : null,
              productName: item.productName,
              sizeName: item.sizeName,
              quantity: item.quantity,
              unitSellingPrice: item.unitSellingPrice ? toApiString(item.unitSellingPrice) : '0',
              lineSubtotal: item.lineSubtotal ? toApiString(item.lineSubtotal) : '0',
              addonNames: item.addonNames ?? [],
              notes: item.notes ?? '',
              status: item.status
            }));
        }
      }
    }
  }
  const occupancy = table.outOfService
    ? 'OUT_OF_SERVICE'
    : session
    ? 'OCCUPIED'
    : table.isReserved
    ? 'RESERVED'
    : 'EMPTY';
  return {
    table: tableDto(table),
    occupancy,
    session: session ? sessionDto(session) : null,
    order,
    items
  };
}

export async function getSessionDetails(id, context = {}) {
  const models = context.tablesModels ?? { TableSession };
  const orderModels = context.tablesOrderModels ?? { Order, OrderItem };
  const session = await models.TableSession.findById(id).lean();
  if (!session)
    throw new ApiError({ code: 'SESSION_NOT_FOUND', status: 404, messageAr: 'الجلسة غير موجودة' });
  let order = null;
  let items = [];
  if (session.activeOrderId) {
    let full = null;
    let rows = [];
    if (typeof orderModels.Order?.findById === 'function') {
      const orderQuery = orderModels.Order.findById(session.activeOrderId);
      full = typeof orderQuery?.lean === 'function' ? await orderQuery.lean() : await orderQuery;
    }
    if (typeof orderModels.OrderItem?.find === 'function') {
      const itemQuery = orderModels.OrderItem.find({ orderId: session.activeOrderId });
      if (typeof itemQuery?.sort === 'function') {
        const sorted = itemQuery.sort({ lineNo: 1, _id: 1 });
        rows = typeof sorted?.lean === 'function' ? await sorted.lean() : (await sorted ?? []);
      } else if (typeof itemQuery?.lean === 'function') {
        rows = await itemQuery.lean();
      } else if (typeof itemQuery?.then === 'function') {
        rows = await itemQuery;
      } else if (Array.isArray(itemQuery)) {
        rows = itemQuery;
      }
    }
    if (full) {
      order = {
        id: String(full._id),
        orderNumber: full.orderNumber,
        status: full.status,
        subtotal: full.subtotal ? toApiString(full.subtotal) : '0',
        discount: full.discount ? toApiString(full.discount) : '0',
        tax: full.tax ? toApiString(full.tax) : '0',
        total: full.total ? toApiString(full.total) : '0',
        paidAmount: full.paidAmount ? toApiString(full.paidAmount) : '0',
        balanceDue: full.balanceDue ? toApiString(full.balanceDue) : '0',
        customerName: full.customerName ?? '',
        customerPhone: full.customerPhone ?? '',
        version: full.version ?? 0
      };
      items = (rows ?? [])
        .filter((item) => item.status !== 'CANCELLED')
        .map((item) => ({
          id: String(item._id),
          lineNo: item.lineNo,
          roundNumber: item.roundNumber ?? 1,
          productId: item.productId ? String(item.productId) : null,
          productName: item.productName,
          sizeName: item.sizeName,
          quantity: item.quantity,
          unitSellingPrice: item.unitSellingPrice ? toApiString(item.unitSellingPrice) : '0',
          lineSubtotal: item.lineSubtotal ? toApiString(item.lineSubtotal) : '0',
          addonNames: item.addonNames ?? [],
          notes: item.notes ?? '',
          status: item.status
        }));
    }
  }
  return { session: sessionDto(session), order, items };
}

export async function getTableSummary(id, context = {}) {
  const details = await getTableDetails(id, context);
  if (!details.session) {
    return { ...details, items: [] };
  }
  const sessionFull = await getSessionDetails(details.session.id, context);
  return {
    table: details.table,
    occupancy: details.occupancy,
    session: sessionFull.session,
    order: sessionFull.order,
    items: sessionFull.items
  };
}

export async function getActiveSessionByTableId(tableId, context = {}) {
  const models = context.tablesModels ?? { TableSession };
  const session = context.session ?? context.tx?.session;
  const q = models.TableSession.findOne({
    tableId,
    status: { $in: ['OPEN', 'CLOSING'] }
  });
  return session ? q.session(session).lean() : q.lean();
}

export async function getSessionById(id, context = {}) {
  const models = context.tablesModels ?? { TableSession };
  const session = context.session ?? context.tx?.session;
  const q = models.TableSession.findById(id);
  return session ? q.session(session).lean() : q.lean();
}

export async function getSessionPrintData(id, context = {}) {
  const details = await getSessionDetails(id, context);
  return {
    ...details,
    printedAt: context.now ?? new Date()
  };
}
