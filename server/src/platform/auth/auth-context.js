import { ApiError } from '../http/api-error.js';

export function createAnonymousContext({ requestId, ip, userAgent, branchId = null } = {}) {
  const emptySet = new Set();
  return Object.freeze({
    actorType: 'ANONYMOUS',
    actorId: null,
    branchId: branchId ? String(branchId) : null,
    permissions: Object.freeze([]),
    permissionSet: Object.freeze(emptySet),
    requestId,
    ip,
    userAgent
  });
}

export function createEmployeeContext({
  employeeId,
  employeeName,
  deviceId,
  sessionId,
  branchId = null,
  roleIds = [],
  permissions = [],
  requestId,
  ip,
  userAgent
}) {
  if (!employeeId || !deviceId)
    throw new ApiError({
      code: 'INVALID_AUTH_CONTEXT',
      status: 401,
      messageAr: 'بيانات جلسة الموظف غير مكتملة'
    });
  const permSet = new Set(permissions);
  return Object.freeze({
    actorType: 'EMPLOYEE',
    actorName: employeeName ?? null,
    actorId: String(employeeId),
    deviceId: String(deviceId),
    sessionId: sessionId ? String(sessionId) : null,
    branchId: branchId ? String(branchId) : null,
    roleIds: Object.freeze([...roleIds]),
    permissions: Object.freeze([...permSet]),
    permissionSet: Object.freeze(permSet),
    requestId,
    ip,
    userAgent
  });
}

export function hasPermission(context, permission) {
  if (!context) return false;
  // The frozen array is authoritative; Object.freeze does not freeze Set entries.
  return Array.isArray(context.permissions) && (context.permissions.includes('*') || context.permissions.includes(permission));
}

export function requireContextPermission(context, permission) {
  if (!hasPermission(context, permission))
    throw new ApiError({
      code: 'FORBIDDEN',
      status: 403,
      messageAr: 'ليس لديك صلاحية لتنفيذ العملية'
    });
}
