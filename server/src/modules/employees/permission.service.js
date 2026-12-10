import { ApiError } from '../../platform/http/api-error.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { nextEmployeeEventSequence } from './employee-event-sequence.js';
import {
  Employee,
  EmployeePageAccess,
  EmployeePermission,
  Permission,
  Role,
  RolePermission
} from './employee.models.js';

const permissionCache = new Map();
const PERMISSION_CACHE_TTL_MS = 30_000;
const PERMISSION_CACHE_MAX = 500;
const EMPLOYEES_PAGE_KEY = 'employees';

// EMP-C05: Process-level singleton cache for static permission catalog
let staticCatalogCache = null;
let staticCatalogCacheTime = 0;
const CATALOG_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

export function invalidatePermissionCatalogCache() {
  staticCatalogCache = null;
  staticCatalogCacheTime = 0;
}

export async function getStaticPermissionCatalog(models, session = null) {
  const now = Date.now();
  if (staticCatalogCache && now - staticCatalogCacheTime < CATALOG_CACHE_TTL_MS) {
    return staticCatalogCache;
  }
  const query = models.Permission.find({});
  if (session) query.session(session);
  const catalog = await query.lean();
  staticCatalogCache = catalog;
  staticCatalogCacheTime = now;
  return catalog;
}

function isSystemAdminRole(role) {
  return role?.name === 'Admin' || role?.isSystem === true || (role?.level ?? 0) >= 100;
}

function permissionCacheKey(employee) {
  return `emp:perm:${employee._id}:${employee.roleId}:${employee.permissionsVersion}`;
}

async function loadEmployeePermissions(employee, models) {
  const [catalog, roleLinks, overrides, pages] = await Promise.all([
    getStaticPermissionCatalog(models),
    models.RolePermission.find({ roleId: employee.roleId }).lean(),
    models.EmployeePermission.find({ employeeId: employee._id }).lean(),
    models.EmployeePageAccess.find({ employeeId: employee._id }).lean()
  ]);
  const byId = new Map(catalog.map((item) => [String(item._id), item]));
  const effective = new Map(roleLinks.map((link) => [String(link.permissionId), 'ALLOW']));
  for (const override of overrides) effective.set(String(override.permissionId), override.effect);
  return {
    permissionKeys: [...effective]
      .filter(([, effect]) => effect === 'ALLOW')
      .map(([permissionId]) => byId.get(permissionId)?.key)
      .filter(Boolean),
    rows: [...effective]
      .map(([permissionId, effect]) => ({ ...byId.get(permissionId), effect }))
      .filter((row) => row.key),
    pages
  };
}

export function invalidateEmployeePermissionCache(employeeId) {
  const idStr = String(employeeId);
  for (const key of permissionCache.keys()) {
    if (key.includes(`:${idStr}:`)) {
      permissionCache.delete(key);
    }
  }
}

export function clearPermissionCache() {
  permissionCache.clear();
}

export function getPermissionCacheStats() {
  return {
    size: permissionCache.size,
    maxSize: PERMISSION_CACHE_MAX,
    ttlMs: PERMISSION_CACHE_TTL_MS
  };
}

export async function resolveEmployeePermissions(employee, context = {}) {
  const models = context.models ?? {
    Permission,
    RolePermission,
    EmployeePermission,
    EmployeePageAccess
  };
  if (context.models || context.disablePermissionCache)
    return loadEmployeePermissions(employee, models);

  try {
    const key = permissionCacheKey(employee);
    const now = Date.now();
    const cached = permissionCache.get(key);
    if (cached?.expiresAt > now) return cached.promise;
    if (permissionCache.size >= PERMISSION_CACHE_MAX)
      permissionCache.delete(permissionCache.keys().next().value);
    const promise = loadEmployeePermissions(employee, models).catch((error) => {
      permissionCache.delete(key);
      throw error;
    });
    permissionCache.set(key, { promise, expiresAt: now + PERMISSION_CACHE_TTL_MS });
    return promise;
  } catch (err) {
    // EMP-S11: Graceful degradation fallback on cache failure
    console.warn('[PermissionCache] Degraded gracefully to database query:', err.message);
    return loadEmployeePermissions(employee, models);
  }
}

async function replacePermissionMatrixInTransaction(input, context = {}) {
  const models = context.models ?? {
    Employee,
    Role,
    Permission,
    EmployeePermission,
    EmployeePageAccess
  };
  const employee = await models.Employee.findById(input.employeeId).session(context.session);
  if (!employee)
    throw new ApiError({ code: 'EMPLOYEE_NOT_FOUND', status: 404, messageAr: 'الموظف غير موجود' });
  if (employee.permissionsVersion !== input.expectedPermissionsVersion)
    throw new ApiError({
      code: 'VERSION_CONFLICT',
      status: 409,
      messageAr: 'صلاحيات الموظف تغيرت، أعد تحميل الصفحة'
    });
  const role = await models.Role.findById(input.roleId).session(context.session);
  if (!role)
    throw new ApiError({ code: 'ROLE_NOT_FOUND', status: 404, messageAr: 'الدور غير موجود' });

  // EMP-F15: Root Admin Sovereign Immunity - Cannot restrict Root Admin permissions or hide pages
  if (employee.isRootAdmin && (!isSystemAdminRole(role) || input.pages?.some((p) => p.visible === false))) {
    throw new ApiError({
      code: 'ROOT_ADMIN_IMMUNITY',
      status: 403,
      messageAr: 'لا يمكن تقليص صلاحيات أو حجب صفحات مسؤول النظام الأساسي'
    });
  }
  const permissionKeys = [...new Set(input.permissions.map((item) => item.permissionKey))];
  const permissions = await models.Permission.find({ key: { $in: permissionKeys } }).session(
    context.session
  );
  if (permissions.length !== permissionKeys.length)
    throw new ApiError({
      code: 'UNKNOWN_PERMISSION',
      status: 422,
      messageAr: 'توجد صلاحية غير معرفة'
    });
  const employeesPermissions = permissions.filter((permission) => permission.pageKey === EMPLOYEES_PAGE_KEY);
  if (!isSystemAdminRole(role) && employeesPermissions.length)
    throw new ApiError({
      code: 'EMPLOYEES_MODULE_ADMIN_ONLY',
      status: 422,
      messageAr: 'لا يمكن منح صلاحيات قسم الموظفين إلا لمدير النظام'
    });
  const pages = isSystemAdminRole(role)
    ? input.pages
    : input.pages.filter((page) => page.pageKey !== EMPLOYEES_PAGE_KEY);

  // EMP-F09: Compute granular forensic diff of granted and revoked permissions
  const previousPermissions = await models.EmployeePermission.find({ employeeId: employee._id })
    .populate('permissionId')
    .session(context.session)
    .lean();

  const previousKeys = new Set(
    previousPermissions
      .map((p) => p.permissionId?.key || p.permissionKey)
      .filter(Boolean)
  );
  const newAllowedKeys = new Set(
    input.permissions
      .filter((p) => p.effect === 'ALLOW')
      .map((p) => p.permissionKey)
  );

  const addedKeys = [...newAllowedKeys].filter((k) => !previousKeys.has(k)).sort();
  const revokedKeys = [...previousKeys].filter((k) => !newAllowedKeys.has(k)).sort();

  await models.EmployeePermission.deleteMany(
    { employeeId: employee._id },
    { session: context.session }
  );
  if (permissions.length)
    await models.EmployeePermission.insertMany(
      permissions.map((permission) => ({
        employeeId: employee._id,
        permissionId: permission._id,
        effect: input.permissions.find((item) => item.permissionKey === permission.key).effect,
        grantedBy: context.actorId
      })),
      { session: context.session }
    );
  await models.EmployeePageAccess.deleteMany(
    { employeeId: employee._id },
    { session: context.session }
  );
  if (pages.length)
    await models.EmployeePageAccess.insertMany(
      pages.map((page) => ({
        ...page,
        employeeId: employee._id,
        updatedBy: context.actorId
      })),
      { session: context.session }
    );
  employee.roleId = role._id;
  employee.eventSequence = nextEmployeeEventSequence(employee);
  employee.permissionsVersion += 1;
  await employee.save({ session: context.session });
  // EMP-C08: Immediate cache eviction for updated employee permissions
  invalidateEmployeePermissionCache(employee._id);
  await writeAudit(
    {
      eventType: 'EMPLOYEE_PERMISSIONS_REPLACED',
      category: 'SECURITY',
      module: 'employees',
      action: 'PERMISSIONS_REPLACED',
      actor: { type: context.actorType, id: context.actorId },
      entity: { type: 'Employee', id: employee._id },
      result: 'SUCCESS',
      severity: 'WARNING',
      metadataSafe: {
        permissionsVersion: employee.permissionsVersion,
        diff: {
          added: addedKeys,
          revoked: revokedKeys
        }
      },
      requestId: context.requestId
    },
    context
  );
  await enqueueDomainEvent(
    {
      aggregateType: 'Employee',
      aggregateId: String(employee._id),
      eventType: 'employee.permissions-replaced',
      payload: {
        employeeId: String(employee._id),
        permissionsVersion: employee.permissionsVersion
      },
      sequence: employee.eventSequence
    },
    context
  );
  return {
    employee,
    role,
    permissions,
    pages,
    permissionsVersion: employee.permissionsVersion
  };
}

export async function replacePermissionMatrix(input, context = {}) {
  return runInTransaction(
    (tx) => replacePermissionMatrixInTransaction(input, { ...context, session: tx.session }),
    context,
    context.transactionOptions
  );
}
