import { buildPageMeta, buildSkipLimit, parsePage } from '../../platform/database/pagination.js';
import { ApiError } from '../../platform/http/api-error.js';
import { hasPermission } from '../../platform/auth/auth-context.js';
import { AUTH_PERMISSIONS } from '../../shared/constants/auth.constants.js';
import { normalizeArabicName } from '../../shared/utils/normalize-name.js';
import { Employee, EmployeeDevice, Role } from './employee.models.js';
import { toDeviceDto, toEmployeeDto, toEmployeePrivateDto } from './employee.mapper.js';
import { resolveEmployeePermissions } from './permission.service.js';

let cachedRoles = null;
let cachedRolesAt = 0;

export function invalidateRolesQueryCache() {
  cachedRoles = null;
  cachedRolesAt = 0;
}

async function getCachedRoles(RoleModel) {
  const now = Date.now();
  if (cachedRoles && now - cachedRolesAt < 5 * 60 * 1000) {
    return cachedRoles;
  }
  cachedRoles = await RoleModel.find({}).sort({ level: -1, name: 1 }).lean();
  cachedRolesAt = now;
  return cachedRoles;
}

export async function getEmployeesScreen(filters = {}, context = {}) {
  const models = context.models ?? { Employee, Role, EmployeeDevice };
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const query = { isDeleted: { $ne: true } };
  if (filters.status) query.status = filters.status;
  // EMP-D11: Branch scoping and multi-branch data isolation
  const targetBranchId = context.branchId || filters.branchId || null;
  if (targetBranchId) query.branchId = targetBranchId;

  // EMP-F16: Multi-field search across normalizedName, position, phone, and employeeCode
  if (filters.search) {
    const rawSearch = String(filters.search).trim();
    const normalizedSearch = normalizeArabicName(rawSearch);
    const escaped = normalizedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rawEscaped = rawSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.$or = [
      { normalizedName: { $regex: escaped, $options: 'i' } },
      { position: { $regex: rawEscaped, $options: 'i' } },
      { phone: { $regex: rawEscaped, $options: 'i' } },
      { employeeCode: { $regex: rawEscaped, $options: 'i' } }
    ];
  }

  // EMP-C06: Streamlined queries eliminating the 5-queries scatter anti-pattern
  const isDefaultView = page === 1 && !filters.search && !filters.status;

  const [employees, totalItems, roles, activeCount, pendingDevices] = await Promise.all([
    models.Employee.find(query)
      .sort({ normalizedName: 1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    models.Employee.countDocuments(query),
    getCachedRoles(models.Role),
    isDefaultView
      ? models.Employee.countDocuments({ status: 'ACTIVE', isDeleted: { $ne: true } })
      : Promise.resolve(null),
    isDefaultView
      ? models.EmployeeDevice.countDocuments({ status: 'PENDING' })
      : Promise.resolve(null)
  ]);

  // EMP-C12: Pre-resolve roleName via cached roles map to provide O(1) direct reads on client
  const roleNameMap = new Map((roles || []).map((r) => [String(r._id), r.name]));
  const enrichedEmployees = employees.map((emp) => {
    const roleIdStr = String(emp.roleId?._id || emp.roleId || '');
    const roleName = emp.roleName || (roleIdStr ? roleNameMap.get(roleIdStr) : null) || emp.roleId?.name || null;
    return toEmployeeDto({ ...emp, roleName });
  });

  return {
    summary: {
      total: totalItems,
      active: activeCount ?? totalItems,
      pendingDevices: pendingDevices ?? 0
    },
    employees: enrichedEmployees,
    roles: roles.map((role) => ({ id: String(role._id), name: role.name, level: role.level })),
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { normalizedName: 1 } })
  };
}

export async function getEmployeeDetails(employeeId, includes = [], context = {}) {
  const models = context.models ?? { Employee, EmployeeDevice };
  const canReveal =
    includes.includes('password') && hasPermission(context, AUTH_PERMISSIONS.PASSWORD_VIEW);
  let query = models.Employee.findById(employeeId);
  if (canReveal) query = query.select('+passwordPlainText');
  const employee = await query.lean();
  if (!employee)
    throw new ApiError({ code: 'EMPLOYEE_NOT_FOUND', status: 404, messageAr: 'الموظف غير موجود' });
  const result = toEmployeePrivateDto(employee, context, { revealPassword: canReveal });
  if (includes.includes('devices')) {
    const devices = await models.EmployeeDevice.find({ employeeId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(10)
      .lean();
    result.devices = {
      items: devices.map(toDeviceDto),
      pageMeta: buildPageMeta({
        page: 1,
        limit: 10,
        totalItems: devices.length,
        sort: { createdAt: -1 }
      })
    };
  }
  if (includes.includes('permissions'))
    result.permissions = await resolveEmployeePermissions(employee, context);
  if (includes.includes('attendance')) {
    if (!context.attendancePort?.listByEmployee)
      throw new ApiError({
        code: 'ATTENDANCE_SOURCE_UNAVAILABLE',
        status: 503,
        messageAr: 'سجل الحضور غير متاح'
      });
    result.attendance = await context.attendancePort.listByEmployee(
      employeeId,
      {
        page: Number(context.attendancePage ?? 1),
        limit: Number(context.attendanceLimit ?? 10)
      },
      context
    );
  }
  if (includes.includes('activity')) {
    if (!context.auditPort?.listByActor)
      throw new ApiError({
        code: 'ACTIVITY_SOURCE_UNAVAILABLE',
        status: 503,
        messageAr: 'سجل الأحداث غير متاح'
      });
    const activityPage = Number(context.activityPage ?? 1);
    const activityLimit = Number(context.activityLimit ?? 10);
    result.activity = await context.auditPort.listByActor(
      employeeId,
      { page: activityPage, limit: activityLimit },
      context
    );
  }
  return result;
}

export async function listEmployeeDevices(filters = {}, context = {}) {
  const models = context.models ?? { EmployeeDevice };
  const { page, limit } = parsePage(filters);
  const { skip } = buildSkipLimit({ page, limit });
  const query = {
    ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
    ...(filters.status ? { status: filters.status } : {})
  };
  const [devices, totalItems] = await Promise.all([
    models.EmployeeDevice.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    models.EmployeeDevice.countDocuments(query)
  ]);
  return {
    items: devices.map(toDeviceDto),
    pageMeta: buildPageMeta({ page, limit, totalItems, sort: { createdAt: -1 } })
  };
}
