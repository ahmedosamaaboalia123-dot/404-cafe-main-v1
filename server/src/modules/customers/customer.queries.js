import { buildPageMeta, buildSkipLimit, parsePage } from '../../platform/database/pagination.js';
import { ApiError } from '../../platform/http/api-error.js';
import { normalizePhone } from '../../shared/utils/normalize-phone.js';
import { normalizeName } from '../../shared/utils/normalize-name.js';
import { Customer, CustomerMarketingMessage } from './customer.models.js';
import { customerDto } from './customer.mapper.js';

export async function getCustomersScreen(filters = {}, context = {}) {
  const models = context.customerModels ?? { Customer, CustomerMarketingMessage };
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const query = {};
  if (filters.status) query.status = filters.status;
  if (filters.search) {
    const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const conditions = [
      { normalizedName: { $regex: `^${escape(normalizeName(filters.search))}` } }
    ];
    if (filters.search.replace(/\D/g, ''))
      conditions.push({
        phoneNormalized: {
          $regex: escape(normalizePhone(filters.search.replace(/\D/g, '')))
        }
      });
    query.$or = conditions;
  }
  const sortDir = filters.sortOrder === 'asc' ? 1 : -1;
  const sortField = filters.sortBy || 'createdAt';
  const sortSpec = { [sortField]: sortDir, _id: sortDir };
  const [facetResult] = await models.Customer.aggregate([
    { $match: query },
    {
      $facet: {
        rows: [{ $sort: sortSpec }, { $skip: skip }, { $limit: limit }],
        stats: [
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              active: { $sum: { $cond: [{ $eq: ['$status', 'ACTIVE'] }, 1, 0] } },
              blocked: { $sum: { $cond: [{ $eq: ['$status', 'BLOCKED'] }, 1, 0] } },
              totalSales: { $sum: { $toDouble: { $ifNull: ['$lifetimeValue', 0] } } },
              totalOrders: { $sum: { $ifNull: ['$orderCount', 0] } }
            }
          }
        ]
      }
    }
  ]);
  const rows = facetResult?.rows ?? [];
  const stats = facetResult?.stats?.[0] ?? {
    total: 0,
    active: 0,
    blocked: 0,
    totalSales: 0,
    totalOrders: 0
  };
  const totalItems = stats.total;
  const aov = stats.totalOrders > 0 ? Number((stats.totalSales / stats.totalOrders).toFixed(2)) : 0;
  return {
    summary: {
      total: totalItems,
      active: stats.active,
      blocked: stats.blocked,
      totalSales: Number(stats.totalSales.toFixed(2)),
      aov
    },
    customers: rows.map(customerDto),
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { createdAt: -1 } })
  };
}

export async function getCustomerDetails(id, include = {}, context = {}) {
  const models = context.customerModels ?? { Customer, CustomerMarketingMessage };
  const customer = await models.Customer.findById(id).lean();
  if (!customer)
    throw new ApiError({ code: 'CUSTOMER_NOT_FOUND', status: 404, messageAr: 'العميل غير موجود' });
  const result = { customer: customerDto(customer) };
  if (include.orders) {
    result.orders = context.customersOrdersPort?.listByCustomer
      ? await context.customersOrdersPort.listByCustomer(customer._id, include.orders, context)
      : null;
  }
  if (include.reviews) {
    result.reviews = context.customersReviewsPort?.listByCustomer
      ? await context.customersReviewsPort.listByCustomer(customer._id, include.reviews, context)
      : null;
  }
  if (include.marketing) {
    const messages = await models.CustomerMarketingMessage.find({ customerId: customer._id })
      .sort({ createdAt: -1, _id: -1 }).limit(100).populate('sentBy', 'name').lean();
    const total = messages.length < 100
      ? messages.length
      : await models.CustomerMarketingMessage.countDocuments({ customerId: customer._id });
    result.marketing = {
      total,
      items: messages.map((message) => ({ id: String(message._id), templateName: message.templateName, phone: message.phone, message: message.message, sentAt: message.createdAt, employeeName: message.sentBy?.name ?? 'غير متاح' }))
    };
  }
  return result;
}

export async function getCustomerRetentionMetrics(context = {}) {
  const models = context.customerModels ?? { Customer, CustomerMarketingMessage };
  const [agg] = await models.Customer.aggregate([
    {
      $group: {
        _id: null,
        totalCustomers: { $sum: 1 },
        repeatCustomers: { $sum: { $cond: [{ $gt: ['$orderCount', 1] }, 1, 0] } },
        totalLifetimeValue: { $sum: { $toDouble: { $ifNull: ['$lifetimeValue', 0] } } }
      }
    }
  ]);
  const totalCustomers = agg?.totalCustomers ?? 0;
  const repeatCustomers = agg?.repeatCustomers ?? 0;
  const retentionRate =
    totalCustomers > 0 ? Number(((repeatCustomers / totalCustomers) * 100).toFixed(2)) : 0;
  return {
    totalCustomers,
    repeatCustomers,
    retentionRate,
    totalLifetimeValue: Number((agg?.totalLifetimeValue ?? 0).toFixed(2))
  };
}
