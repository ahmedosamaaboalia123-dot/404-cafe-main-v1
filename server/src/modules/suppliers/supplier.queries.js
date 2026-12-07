import { buildPageMeta, buildSkipLimit, parsePage } from '../../platform/database/pagination.js';
import { toApiString } from '../../platform/database/decimal.js';
import { ApiError } from '../../platform/http/api-error.js';
import { normalizeName } from '../../shared/utils/normalize-name.js';
import { normalizePhone } from '../../shared/utils/normalize-phone.js';
import { Supplier, SupplierAccount, SupplierAccountEntry, SupplierGlobalMetrics } from './supplier.models.js';
import { toAccountDto, toEntryDto, toSupplierDto } from './supplier.mapper.js';

const escaped = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function getSuppliersGlobalMetrics(models = { Supplier, SupplierAccount, SupplierGlobalMetrics }) {
  // O(1) Materialized singleton check if available (ISSUE-44)
  if (typeof models.SupplierGlobalMetrics?.findById === 'function') {
    const cached = await models.SupplierGlobalMetrics.findById('GLOBAL_SUPPLIER_METRICS').lean();
    if (cached) {
      return {
        totalSuppliers: Number(cached.totalSuppliers ?? 0),
        totalDebt: toApiString(cached.totalDebt ?? '0'),
        totalReceivable: toApiString(cached.totalReceivable ?? '0')
      };
    }
  }

  const [activeSuppliersCount, balances] = await Promise.all([
    models.Supplier.countDocuments({ status: { $ne: 'ARCHIVED' } }),
    models.SupplierAccount.aggregate([
      {
        $group: {
          _id: null,
          totalDebt: { $sum: '$debtBalance' },
          totalReceivable: { $sum: '$receivableBalance' }
        }
      }
    ])
  ]);
  const totals = balances[0] ?? { totalDebt: '0', totalReceivable: '0' };
  return {
    totalSuppliers: activeSuppliersCount,
    totalDebt: toApiString(totals.totalDebt),
    totalReceivable: toApiString(totals.totalReceivable)
  };
}

export async function getSuppliersScreen(filters = {}, context = {}) {
  const models = context.models ?? { Supplier, SupplierAccount };
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const match = {};

  // Status filtering (ISSUE-12)
  if (filters.status === 'ARCHIVED') {
    match.status = 'ARCHIVED';
  } else if (filters.status === 'ALL') {
    // Return all without status restriction
  } else {
    // Default: active only
    match.status = { $ne: 'ARCHIVED' };
  }

  // City filter (ISSUE-14)
  if (filters.city) {
    match.city = filters.city;
  }

  // Accelerated search via prefix on indexed normalizedName and phone (ISSUE-23)
  if (filters.search) {
    const rawSearch = filters.search.trim();
    const norm = normalizeName(rawSearch);
    const phoneNorm = normalizePhone(rawSearch).replace(/^\+/, '');

    const orConditions = [
      { normalizedName: { $regex: `^${escaped(norm)}`, $options: 'i' } },
      { contactPerson: { $regex: escaped(rawSearch), $options: 'i' } }
    ];
    if (phoneNorm) {
      orConditions.push({ phoneNormalized: { $regex: escaped(phoneNorm) } });
    }
    match.$or = orConditions;
  }

  const [rows, totalItems, globalMetrics, cities] = await Promise.all([
    models.Supplier.aggregate([
      { $match: match },
      { $sort: { createdAt: -1, _id: -1 } },
      { $skip: skip },
      { $limit: limit },
      {
        $lookup: {
          from: 'supplieraccounts',
          localField: '_id',
          foreignField: 'supplierId',
          as: 'account'
        }
      },
      { $set: { account: { $first: '$account' } } }
    ]),
    models.Supplier.countDocuments(match),
    getSuppliersGlobalMetrics(models),
    models.Supplier.distinct('city')
  ]);

  return {
    summary: {
      totalSuppliers: globalMetrics.totalSuppliers,
      matchedSuppliers: totalItems,
      totalDebt: globalMetrics.totalDebt,
      totalReceivable: globalMetrics.totalReceivable
    },
    filters: { cities: cities.sort() },
    suppliers: rows.map((row) => ({
      ...toSupplierDto(row),
      debtBalance: toApiString(row.account?.debtBalance ?? '0'),
      receivableBalance: toApiString(row.account?.receivableBalance ?? '0')
    })),
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { createdAt: -1 } })
  };
}

export async function getSuppliersOptions(query = {}, context = {}) {
  const models = context.models ?? { Supplier };
  const search = query.search ? query.search.trim() : '';
  const filter = { status: { $ne: 'ARCHIVED' } };

  if (search) {
    const norm = normalizeName(search);
    const phoneNorm = normalizePhone(search).replace(/^\+/, '');
    const or = [
      { normalizedName: { $regex: `^${escaped(norm)}`, $options: 'i' } },
      { contactPerson: { $regex: escaped(search), $options: 'i' } }
    ];
    if (phoneNorm) {
      or.push({ phoneNormalized: { $regex: escaped(phoneNorm) } });
    }
    filter.$or = or;
  }

  const limit = Math.min(Number(query.limit) || 20, 50);
  const items = await models.Supplier.find(filter)
    .sort({ name: 1, _id: 1 })
    .limit(limit)
    .select({ name: 1, contactPerson: 1, phone: 1, city: 1, status: 1 })
    .lean();

  return items.map((item) => ({
    id: String(item._id),
    name: item.name,
    contactPerson: item.contactPerson,
    phone: item.phone,
    city: item.city
  }));
}

export async function getSupplierDetails(id, includes = [], context = {}) {
  const models = context.models ?? { Supplier, SupplierAccount, SupplierAccountEntry };
  const supplier = await models.Supplier.findById(id).lean();
  if (!supplier)
    throw new ApiError({ code: 'SUPPLIER_NOT_FOUND', status: 404, messageAr: 'المورد غير موجود' });
  const result = { supplier: toSupplierDto(supplier) };
  if (includes.includes('account')) {
    const account = await models.SupplierAccount.findOne({ supplierId: id }).lean();
    result.account = toAccountDto(account);
  }
  if (includes.includes('recentEntries')) {
    const [entries, totalEntries] = await Promise.all([
      models.SupplierAccountEntry.find({ supplierId: id })
        .populate('recordedBy', 'name')
        .populate('updatedBy', 'name')
        .sort({ occurredOn: -1, sequenceNo: -1 })
        .limit(10)
        .lean(),
      typeof models.SupplierAccountEntry.countDocuments === 'function'
        ? models.SupplierAccountEntry.countDocuments({ supplierId: id })
        : Promise.resolve(null)
    ]);
    result.recentEntries = {
      items: entries.map(toEntryDto),
      pageMeta: buildPageMeta({
        page: 1,
        limit: 10,
        totalItems: totalEntries ?? entries.length,
        sort: { occurredOn: -1, sequenceNo: -1 }
      })
    };
  }
  if (includes.includes('materials')) {
    if (typeof context.materialsPort?.listBySupplier !== 'function')
      throw new ApiError({
        code: 'MATERIALS_SERVICE_UNAVAILABLE',
        status: 503,
        messageAr: 'خدمة المواد الخام غير متاحة حاليًا',
        retryable: true
      });
    result.materials = await context.materialsPort.listBySupplier(
      id,
      { page: 1, limit: 10 },
      context
    );
  }
  return result;
}

export async function listSupplierEntries(supplierId, filters = {}, context = {}) {
  const models = context.models ?? { SupplierAccount, SupplierAccountEntry };
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const match = { supplierId };
  if (filters.kind) match.kind = filters.kind;
  if (filters.from || filters.to)
    match.occurredOn = {
      ...(filters.from ? { $gte: filters.from } : {}),
      ...(filters.to ? { $lte: filters.to } : {})
    };
  const [entries, totalItems, account] = await Promise.all([
    models.SupplierAccountEntry.find(match)
      .populate('recordedBy', 'name')
      .populate('updatedBy', 'name')
      .sort({ occurredOn: -1, sequenceNo: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    models.SupplierAccountEntry.countDocuments(match),
    models.SupplierAccount.findOne({ supplierId }).lean()
  ]);
  if (!account)
    throw new ApiError({
      code: 'SUPPLIER_ACCOUNT_NOT_FOUND',
      status: 404,
      messageAr: 'حساب المورد غير موجود'
    });
  return {
    items: entries.map(toEntryDto),
    account: toAccountDto(account),
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { occurredOn: -1, sequenceNo: -1 } })
  };
}

export async function listSupplierSummaries(context = {}) {
  const model = context.supplierModels?.Supplier ?? Supplier;
  const suppliers = await model
    .find({ status: { $ne: 'ARCHIVED' } })
    .select({ name: 1, contactPerson: 1, phone: 1 })
    .sort({ name: 1, _id: 1 })
    .limit(200)
    .lean();
  return suppliers.map((supplier) => ({
    id: String(supplier._id),
    name: supplier.name,
    contactPerson: supplier.contactPerson ?? '',
    phone: supplier.phone ?? ''
  }));
}
