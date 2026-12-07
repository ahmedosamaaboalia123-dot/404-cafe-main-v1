import { DateTime } from 'luxon';
import { add, toApiString } from '../../platform/database/decimal.js';
import { Order } from '../orders/order.models.js';
import { Table, TableSession } from '../tables/tables.models.js';
import { TableServiceRequest } from '../table-services/table-services.models.js';
import { DeliveryAssignment } from '../delivery/delivery.models.js';
import { Delegate } from '../delivery/delivery.models.js';
import { CashDrawerShift } from '../drawer/drawer.models.js';
import { DashboardDaily } from './dashboard.models.js';

export function cairoPeriod(date = new Date()) {
  return DateTime.fromJSDate(date).setZone('Africa/Cairo').toFormat('yyyy-MM-dd');
}

export function cairoDayRange(period) {
  const start = DateTime.fromFormat(period, 'yyyy-MM-dd', { zone: 'Africa/Cairo' }).startOf('day');
  return { start: start.toUTC().toJSDate(), end: start.plus({ days: 1 }).toUTC().toJSDate() };
}

export async function rebuildDashboardProjection(period, context = {}) {
  const models = context.dashboardModels ?? {
    Order,
    Table,
    TableSession,
    TableServiceRequest,
    DeliveryAssignment,
    Delegate,
    CashDrawerShift,
    DashboardDaily
  };
  const now = context.now ?? new Date();
  const { start, end } = cairoDayRange(period);
  const failedSources = [];
  const metrics = {};
  const count = async (source, query) => {
    try {
      return await models[source].countDocuments(query);
    } catch {
      failedSources.push(source);
      return null;
    }
  };
  const [confirmed, preparing, ready, outForDelivery, completedToday, completedDocs] =
    await Promise.all([
      count('Order', { status: 'CONFIRMED' }),
      count('Order', { status: 'PREPARING' }),
      count('Order', { status: 'READY' }),
      count('Order', { status: 'OUT_FOR_DELIVERY' }),
      count('Order', { status: 'COMPLETED', createdAt: { $gte: start, $lt: end } }),
      (async () => {
        try {
          return await models.Order.find({
            status: 'COMPLETED',
            createdAt: { $gte: start, $lt: end }
          })
            .select({ total: 1, fulfillmentType: 1, createdAt: 1 })
            .lean();
        } catch {
          failedSources.push('Order');
          return null;
        }
      })()
    ]);

  const completedTotal = completedDocs
    ? completedDocs.reduce((sum, order) => add(sum, order.total), '0')
    : null;
  const netSalesStr = completedDocs ? toApiString(completedTotal) : null;
  const netSalesNum = Number(netSalesStr || 0);
  const avgTicket = (completedDocs && completedDocs.length > 0)
    ? Math.round((netSalesNum / completedDocs.length) * 100) / 100
    : 0;

  const channelDistribution = {
    DINE_IN: { count: 0, total: 0 },
    TAKEAWAY: { count: 0, total: 0 },
    DELIVERY: { count: 0, total: 0 }
  };

  const hourlyMap = new Map();

  if (Array.isArray(completedDocs)) {
    for (const doc of completedDocs) {
      const type = (doc.fulfillmentType === 'DELIVERY' || doc.fulfillmentType === 'TAKEAWAY')
        ? doc.fulfillmentType
        : 'DINE_IN';
      const docTotal = Number(toApiString(doc.total) || 0);
      channelDistribution[type].count += 1;
      channelDistribution[type].total += docTotal;

      if (doc.createdAt) {
        const hourStr = DateTime.fromJSDate(new Date(doc.createdAt))
          .setZone('Africa/Cairo')
          .toFormat('HH:00');
        const prev = hourlyMap.get(hourStr) || { hour: hourStr, sales: 0, orders: 0 };
        prev.sales += docTotal;
        prev.orders += 1;
        hourlyMap.set(hourStr, prev);
      }
    }
  }

  const hourlySales = Array.from(hourlyMap.values()).sort((a, b) => a.hour.localeCompare(b.hour));

  metrics.orders = {
    confirmed,
    preparing,
    ready,
    outForDelivery,
    completedToday,
    netSales: netSalesStr,
    averageTicket: avgTicket,
    channelDistribution,
    hourlySales
  };
  const [tables, openSessions] = await Promise.all([
    (async () => {
      try {
        return await models.Table.find({}).select({ outOfService: 1 }).lean();
      } catch {
        failedSources.push('Table');
        return null;
      }
    })(),
    count('TableSession', { status: { $in: ['OPEN', 'CLOSING'] } })
  ]);
  metrics.tables = tables
    ? {
        total: tables.length,
        occupied: openSessions,
        outOfService: tables.filter((table) => table.outOfService).length,
        empty: tables.length - (openSessions ?? 0)
      }
    : { total: null, occupied: openSessions, outOfService: null, empty: null };
  const [openServices, highPriority, failedDeliveries, activeDelegates, openShifts] =
    await Promise.all([
      count('TableServiceRequest', { status: 'OPEN' }),
      count('TableServiceRequest', { status: 'OPEN', priority: 'HIGH' }),
      count('DeliveryAssignment', { status: 'FAILED' }),
      count('Delegate', { status: 'ACTIVE' }),
      count('CashDrawerShift', { status: { $in: ['OPEN', 'CLOSING'] } })
    ]);
  let activeShift = null;
  try {
    if (typeof models.CashDrawerShift?.findOne === 'function') {
      const shiftDoc = await models.CashDrawerShift.findOne({ status: { $in: ['OPEN', 'CLOSING'] } })
        .sort({ openedAt: -1 })
        .lean();
      if (shiftDoc) {
        activeShift = {
          shiftNo: shiftDoc.shiftNo,
          openedAt: shiftDoc.openedAt,
          openingBalance: shiftDoc.openingBalance ? toApiString(shiftDoc.openingBalance) : '0',
          status: shiftDoc.status
        };
      }
    }
  } catch {
    // optional active shift preview
  }

  metrics.services = { open: openServices, highPriority: highPriority };
  metrics.deliveries = { failed: failedDeliveries };
  metrics.delegates = { active: activeDelegates };
  metrics.drawer = { openShifts, activeShift };
  metrics.alerts = [
    ...(highPriority > 0
      ? [
          {
            type: 'HIGH_PRIORITY_SERVICES',
            message: 'طلبات خدمة عالية الأولوية',
            count: highPriority
          }
        ]
      : []),
    ...(failedDeliveries > 0
      ? [{ type: 'FAILED_DELIVERIES', message: 'توصيلات متعثرة', count: failedDeliveries }]
      : [])
  ];
  const uniqueFailed = [...new Set(failedSources)];
  const dataQuality = uniqueFailed.length > 0 ? 'ERROR' : 'COMPLETE';
  const sourceVersions = { orders: completedToday, generatedAt: now };
  const update = {
    metrics,
    sourceVersions,
    dataQuality,
    failedSources: uniqueFailed,
    generatedAt: now
  };
  const daily = await models.DashboardDaily.findOneAndUpdate(
    { period },
    { $set: update },
    { upsert: true, new: true }
  );
  return daily;
}
