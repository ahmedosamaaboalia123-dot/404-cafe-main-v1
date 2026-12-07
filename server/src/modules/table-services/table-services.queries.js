import { buildPageMeta, buildSkipLimit, parsePage } from '../../platform/database/pagination.js';
import { ApiError } from '../../platform/http/api-error.js';
import { TableServiceRequest } from './table-services.models.js';
import { serviceRequestDto } from './table-services.mapper.js';
import { SERVICE_TYPES } from './table-services.constants.js';

export async function getServicesScreen(filters = {}, context = {}) {
  const models = context.tableServiceModels ?? { TableServiceRequest };
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const base = {};
  if (filters.type) base.type = filters.type;
  if (filters.tableNumber) base.tableNumberSnapshot = filters.tableNumber;

  const isCompletedTab = filters.tab === 'completed';
  const mainStatus =
    filters.status ??
    (isCompletedTab ? { $in: ['RESOLVED', 'CANCELLED'] } : 'OPEN');
  const mainSort = isCompletedTab ? { requestedAt: -1, _id: -1 } : { requestedAt: 1, _id: 1 };

  const [rows, totalItems, open, highPriority] = await Promise.all([
    models.TableServiceRequest.find({ ...base, status: mainStatus })
      .sort(mainSort)
      .skip(skip)
      .limit(limit)
      .lean(),
    models.TableServiceRequest.countDocuments({ ...base, status: mainStatus }),
    models.TableServiceRequest.countDocuments({ ...base, status: 'OPEN' }),
    models.TableServiceRequest.countDocuments({ ...base, status: 'OPEN', priority: 'HIGH' })
  ]);

  let averageResponseSeconds = null;
  if (typeof models.TableServiceRequest.aggregate === 'function') {
    // TSV-D03: Bound historical stats aggregation to last 30 days & 1000 rows to prevent memory spikes
    const statsSince = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const agg = await models.TableServiceRequest.aggregate([
      {
        $match: {
          ...base,
          status: 'RESOLVED',
          requestedAt: { $gte: statsSince },
          responseDurationSeconds: { $exists: true, $ne: null }
        }
      },
      { $sort: { requestedAt: -1 } },
      { $limit: 1000 },
      { $group: { _id: null, avgDuration: { $avg: '$responseDurationSeconds' } } }
    ]);
    averageResponseSeconds = agg?.[0]?.avgDuration ? Math.round(agg[0].avgDuration) : null;
  } else if (typeof models.TableServiceRequest.find === 'function') {
    const query = models.TableServiceRequest.find({ ...base, status: 'RESOLVED' });
    const sorted = typeof query.sort === 'function' ? query.sort({ requestedAt: -1, _id: -1 }) : query;
    const bounded = typeof sorted.limit === 'function' ? sorted.limit(1000) : sorted;
    const resolved = typeof bounded?.lean === 'function' ? await bounded.lean() : await bounded;
    const durations = (Array.isArray(resolved) ? resolved : [])
      .map((request) => request.responseDurationSeconds)
      .filter((value) => typeof value === 'number');
    averageResponseSeconds =
      durations.length > 0
        ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
        : null;
  }

  // TSV-C02 & TSV-D16: Do not execute wasteful parallel queries for the inactive tab (only return current tab items)
  const openRequests = isCompletedTab ? [] : rows;
  const completedRequests = isCompletedTab ? rows : [];
  return {
    summary: {
      open,
      highPriority,
      averageResponseSeconds
    },
    openRequests: (openRequests ?? []).map(serviceRequestDto),
    completedRequests: (completedRequests ?? []).map(serviceRequestDto),
    filters: {
      types: [...SERVICE_TYPES]
    },
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: mainSort })
  };
}

export async function getServiceRequestDetails(id, context = {}) {
  const models = context.tableServiceModels ?? { TableServiceRequest };
  const request = await models.TableServiceRequest.findById(id).lean();
  if (!request)
    throw new ApiError({
      code: 'SERVICE_NOT_FOUND',
      status: 404,
      messageAr: 'طلب الخدمة غير موجود'
    });
  return { serviceRequest: serviceRequestDto(request) };
}

export async function getGuestActiveServices(guestSession, context = {}) {
  const models = context.tableServiceModels ?? { TableServiceRequest };
  const rows = await models.TableServiceRequest.find({
    guestSessionId: guestSession._id,
    status: { $in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'] }
  })
    .sort({ requestedAt: -1, _id: -1 })
    .lean();
  return { services: (rows ?? []).map(serviceRequestDto) };
}
