import { Employee, Role } from './employee.models.js';
import { sanitizeEmployeeForPublic } from './employee.mapper.js';
import { resolveEmployeePermissions, getPermissionCacheStats } from './permission.service.js';

// EMP-S02: Sovereignty Public Port for Employees Module (ADR-01)

export async function getEmployeeNames(ids = [], context = {}) {
  const model = context.models?.Employee ?? Employee;
  const unique = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))];
  if (!unique.length) return {};
  const rows = await model.find({ _id: { $in: unique } }).select('name').lean();
  return Object.fromEntries(
    rows.map((row) => [String(row._id), row.name ?? null])
  );
}

export async function getEmployeeById(id, context = {}) {
  if (!id) return null;
  const model = context.models?.Employee ?? Employee;
  const employee = await model.findOne({ _id: id, isDeleted: { $ne: true } }).lean();
  if (!employee) return null;
  return sanitizeEmployeeForPublic(employee);
}

export async function hasEmployeePermission(employeeId, permissionKey, context = {}) {
  if (!employeeId || !permissionKey) return false;
  const model = context.models?.Employee ?? Employee;
  const employee = await model.findOne({ _id: employeeId, isDeleted: { $ne: true } });
  if (!employee || employee.status !== 'ACTIVE') return false;
  if (employee.isRootAdmin) return true;

  const resolved = await resolveEmployeePermissions(employee, context);
  return resolved.permissionKeys?.includes(permissionKey) ?? false;
}

export async function getActiveEmployeesSummary(context = {}) {
  const model = context.models?.Employee ?? Employee;
  const [total, active] = await Promise.all([
    model.countDocuments({ isDeleted: { $ne: true } }),
    model.countDocuments({ status: 'ACTIVE', isDeleted: { $ne: true } })
  ]);
  return { total, active, inactive: total - active };
}

// EMP-S20: Module Readiness & Health Probe
export async function getEmployeesHealthProbe(context = {}) {
  const start = Date.now();
  try {
    const model = context.models?.Employee ?? Employee;
    await model.findOne().select('_id').lean();
    const cacheStats = getPermissionCacheStats();
    return {
      status: 'UP',
      latencyMs: Date.now() - start,
      database: 'UP',
      cache: cacheStats
    };
  } catch (error) {
    return {
      status: 'DOWN',
      latencyMs: Date.now() - start,
      database: 'DOWN',
      error: error.message
    };
  }
}
