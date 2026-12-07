import mongoose from 'mongoose';
import { buildPageMeta, buildSkipLimit, parsePage } from '../../platform/database/pagination.js';
import { ApiError } from '../../platform/http/api-error.js';
import { AuditEvent } from '../../platform/audit/audit-event.model.js';
import { orderAuditListItemDto } from './audit.dto.js';

const listItemDto = (event) => ({
  id: event._id ? String(event._id) : '',
  eventNo: event.eventNo,
  eventType: event.eventType,
  module: event.module,
  action: event.action,
  actor: event.actor,
  entity: event.entity,
  result: event.result,
  severity: event.severity,
  occurredAt: event.occurredAt
});

/**
 * AUD-S19: Polymorphic Query Builder
 * Builds a compound-indexed Mongoose query supporting rich, multi-dimensional filters.
 */
export function buildPolymorphicAuditQuery(filters = {}) {
  const query = {};

  // AUD-C12 & ADR-42: Tab separation for Orders vs General Events
  if (filters.tab === 'orders') {
    query.module = 'ORDERS';
  } else if (filters.tab === 'events' && !filters.module) {
    query.module = { $ne: 'ORDERS' };
  }

  if (filters.module) {
    query.module = String(filters.module).trim();
  }

  if (filters.orderNo) {
    const num = Number(filters.orderNo);
    if (Number.isFinite(num)) {
      query['metadataSafe.orderNo'] = num;
    }
  }

  if (filters.eventType) {
    query.eventType = String(filters.eventType).trim();
  }

  if (filters.actorId) {
    const rawActor = String(filters.actorId).trim();
    if (/^[0-9a-fA-F]{24}$/.test(rawActor)) {
      query['actor.id'] = rawActor;
    } else {
      const escaped = rawActor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query['actor.name'] = new RegExp(escaped, 'i');
    }
  }

  if (filters.actorType) {
    query['actor.type'] = String(filters.actorType).trim().toUpperCase();
  }

  if (filters.entityType) {
    query['entity.type'] = String(filters.entityType).trim();
  }

  if (filters.entityId) {
    query['entity.id'] = String(filters.entityId).trim();
  }

  if (filters.result) {
    query.result = String(filters.result).trim().toUpperCase();
  }

  if (filters.severity) {
    query.severity = String(filters.severity).trim().toUpperCase();
  }

  if (filters.from || filters.to) {
    const occurredAt = {};
    if (filters.from) {
      const fromDate = new Date(filters.from);
      if (!Number.isNaN(fromDate.getTime())) {
        occurredAt.$gte = fromDate;
      }
    }
    if (filters.to) {
      const toDate = new Date(filters.to);
      if (!Number.isNaN(toDate.getTime())) {
        occurredAt.$lte = toDate;
      }
    }
    if (Object.keys(occurredAt).length > 0) {
      query.occurredAt = occurredAt;
    }
  }

  if (filters.search && typeof filters.search === 'string') {
    const rawSearch = filters.search.trim();
    if (rawSearch) {
      const escaped = rawSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchRegex = new RegExp(escaped, 'i');
      query.$or = [
        { action: searchRegex },
        { eventType: searchRegex },
        { module: searchRegex },
        { reason: searchRegex },
        { 'entity.type': searchRegex },
        { 'actor.name': searchRegex },
        { 'actor.employeeCode': searchRegex },
        { 'metadataSafe.orderNumber': searchRegex },
        ...(Number.isFinite(Number(rawSearch)) ? [{ eventNo: Number(rawSearch) }, { 'metadataSafe.orderNo': Number(rawSearch) }] : [])
      ];
    }
  }

  return query;
}

/**
 * AUD-F06: Fast actor resolution favoring embedded snapshot
 * Only queries external directories for legacy events lacking snapshots.
 */
async function attachActorNames(events, context = {}) {
  const list = Array.isArray(events) ? events : [events];

  // Only lookup if actor.name is missing from the snapshot
  const employeeIds = [
    ...new Set(
      list
        .filter((event) => event?.actor?.type === 'EMPLOYEE' && event?.actor?.id && !event?.actor?.name)
        .map((event) => String(event.actor.id))
    )
  ];
  const customerOrderIds = [
    ...new Set(
      list
        .filter((event) => event?.actor?.type === 'CUSTOMER' && event?.entity?.type === 'CustomerOrder' && event?.entity?.id && !event?.actor?.name)
        .map((event) => String(event.entity.id))
    )
  ];

  let names = {};
  const port = context.employeeDirectoryPort;
  if (employeeIds.length && port?.getNamesByIds) {
    names = (await port.getNamesByIds(employeeIds, context)) ?? {};
  }

  const employeeModel = context.auditModels?.Employee;
  const roleModel = context.auditModels?.Role;
  let employeeRows = [];
  if (employeeIds.length && employeeModel) {
    employeeRows = await employeeModel.find({ _id: { $in: employeeIds } }).select('name roleId employeeCode').lean();
    for (const row of employeeRows) {
      names[String(row._id)] ??= row.name ?? null;
    }
  }
  const roleIds = [...new Set(employeeRows.map((row) => row.roleId).filter(Boolean).map(String))];
  const roles = roleIds.length && roleModel
    ? await roleModel.find({ _id: { $in: roleIds } }).select('name').lean()
    : [];
  const roleNames = Object.fromEntries(roles.map((row) => [String(row._id), row.name ?? null]));
  const employeeRoleIds = Object.fromEntries(employeeRows.map((row) => [String(row._id), String(row.roleId ?? '')]));

  const orderModel = context.auditModels?.Order;
  const customerOrders = customerOrderIds.length && orderModel
    ? await orderModel.find({ _id: { $in: customerOrderIds } }).select('customerId customerName').lean()
    : [];
  const customerByOrderId = Object.fromEntries(
    customerOrders.map((row) => [String(row._id), { id: row.customerId ? String(row.customerId) : null, name: row.customerName ?? null }])
  );

  const apply = (event) => {
    if (!event?.actor) return event;
    if (event.actor.type === 'EMPLOYEE') {
      const employeeId = String(event.actor.id);
      const name = event.actor.name ?? names[employeeId] ?? null;
      const roleName = event.actor.roleName ?? roleNames[employeeRoleIds[employeeId]] ?? null;
      const hasResolvedName = event.actor.name !== undefined || Boolean(port?.getNamesByIds) || employeeRows.length > 0;
      return {
        ...event,
        actor: {
          ...event.actor,
          ...(hasResolvedName ? { name } : {}),
          ...(roleName ? { roleName } : {})
        }
      };
    }
    if (event.actor.type === 'CUSTOMER') {
      const customer = customerByOrderId[String(event.entity?.id)];
      const customerId = event.actor.id ?? customer?.id ?? null;
      const name = event.actor.name ?? customer?.name ?? null;
      return {
        ...event,
        actor: {
          ...event.actor,
          ...(customerId ? { id: customerId } : {}),
          ...(name ? { name } : {})
        }
      };
    }
    return event;
  };

  return Array.isArray(events) ? list.map(apply) : apply(events);
}

/**
 * AUD-C09 & AUD-S19 & AUD-D09 & AUD-D19:
 * Sub-15ms Index-Optimized Audit Log Screen with Polymorphic Filtering,
 * Strict Lean & Select Projections, and Fast Estimated Document Counting.
 */
export async function getAuditScreen(filters = {}, context = {}) {
  const model = context.auditModel ?? AuditEvent;
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const query = buildPolymorphicAuditQuery(filters);

  // AUD-D19: Fast O(1) Estimated Count when unfiltered, fallback to indexed countDocuments
  const hasFilterKeys = Object.keys(query).length > 0;
  const countPromise = hasFilterKeys
    ? model.countDocuments(query)
    : typeof model.estimatedDocumentCount === 'function'
      ? model.estimatedDocumentCount()
      : model.countDocuments(query);

  // AUD-D09: Selective fields projection with .lean() to prevent memory bloat
  let queryChain = model.find(query);
  if (typeof queryChain.select === 'function') {
    const isOrdersTab = filters.tab === 'orders';
    const fields = isOrdersTab
      ? 'eventNo eventType module action actor entity result severity occurredAt correlationId metadataSafe'
      : 'eventNo eventType module action actor entity result severity occurredAt correlationId';
    queryChain = queryChain.select(fields);
  }
  const rowsPromise = queryChain
    .sort({ occurredAt: -1, _id: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  const summaryPromise = model
    .aggregate([
      { $match: query },
      { $group: { _id: { result: '$result', severity: '$severity' }, count: { $sum: 1 } } }
    ])
    .catch(() => []);

  const [rows, totalItems, summaryRows] = await Promise.all([rowsPromise, countPromise, summaryPromise]);

  const summary = { total: totalItems, success: 0, failed: 0, denied: 0, warning: 0, critical: 0 };
  for (const row of summaryRows) {
    if (row._id?.result === 'SUCCESS') summary.success += row.count;
    else if (row._id?.result === 'FAILED') summary.failed += row.count;
    if (row._id?.result === 'DENIED') summary.denied += row.count;
    if (row._id?.severity === 'WARNING') summary.warning += row.count;
    if (row._id?.severity === 'CRITICAL') summary.critical += row.count;
  }

  return {
    summary,
    items: await attachActorNames(rows.map(listItemDto), context),
    filters: {
      module: filters.module ?? null,
      eventType: filters.eventType ?? null,
      actorId: filters.actorId ?? null,
      actorType: filters.actorType ?? null,
      entityType: filters.entityType ?? null,
      entityId: filters.entityId ?? null,
      result: filters.result ?? null,
      severity: filters.severity ?? null,
      from: filters.from ?? null,
      to: filters.to ?? null,
      search: filters.search ?? null
    },
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { occurredAt: -1 } })
  };
}

/**
 * AUD-D06: Dedicated high-performance query path for Orders Tab (Sub-15ms)
 */
export async function getOrdersAuditScreen(filters = {}, context = {}) {
  const orderFilters = { ...filters, tab: 'orders', module: 'ORDERS' };
  const result = await getAuditScreen(orderFilters, context);
  return {
    ...result,
    items: (result.items || []).map(orderAuditListItemDto)
  };
}

export async function getAuditEvent(id, context = {}) {
  // Lessons Learned: ObjectId guard
  if (!mongoose.isValidObjectId(id)) {
    throw new ApiError({ code: 'AUDIT_NOT_FOUND', status: 404, messageAr: 'الحدث غير موجود' });
  }

  const model = context.auditModel ?? AuditEvent;
  const event = await model.findById(id).lean();
  if (!event) {
    throw new ApiError({ code: 'AUDIT_NOT_FOUND', status: 404, messageAr: 'الحدث غير موجود' });
  }

  const { _id, ...rest } = event;
  return { event: await attachActorNames({ id: String(_id), ...rest }, context) };
}

export async function getEntityTimeline(entityType, entityId, filters = {}, context = {}) {
  const model = context.auditModel ?? AuditEvent;
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const query = { 'entity.type': entityType, 'entity.id': String(entityId) };

  // AUD-D09: Strict select & lean for entity timeline
  let queryChain = model.find(query);
  if (typeof queryChain.select === 'function') {
    queryChain = queryChain.select('eventNo eventType module action actor entity result severity occurredAt correlationId');
  }
  const [rows, totalItems] = await Promise.all([
    queryChain
      .sort({ occurredAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    model.countDocuments(query)
  ]);

  return {
    items: await attachActorNames(
      rows.map((event) => ({
        id: event._id ? String(event._id) : '',
        eventNo: event.eventNo,
        eventType: event.eventType,
        action: event.action,
        actor: event.actor,
        result: event.result,
        severity: event.severity,
        occurredAt: event.occurredAt,
        summary: `${event.action} ${event.result}`
      })),
      context
    ),
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { occurredAt: -1 } })
  };
}
