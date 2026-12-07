import { hasPermission } from '../../platform/auth/auth-context.js';
import { AUTH_PERMISSIONS } from '../../shared/constants/auth.constants.js';

const id = (value) => String(value?._id ?? value?.id ?? value);
export function toEmployeeDto(employee) {
  const isLockedOut = employee.lockoutUntil ? new Date(employee.lockoutUntil) > new Date() : false;
  return {
    id: id(employee),
    employeeCode: employee.employeeCode ?? null, // EMP-F13: Unique business employee code
    name: employee.name,
    position: employee.position,
    phone: employee.phone ?? null, // EMP-F18
    wage: employee.wage ?? 0, // EMP-F18
    roleId: id(employee.roleId),
    roleName: employee.roleName ?? employee.roleId?.name ?? null, // EMP-C12: Pre-resolved role name O(1)
    status: employee.status,
    schedule: {
      workStart: employee.workStart,
      workEnd: employee.workEnd,
      timezone: employee.timezone ?? 'Africa/Cairo',
      graceMinutes: employee.graceMinutes ?? 0
    },
    permissionsVersion: employee.permissionsVersion,
    isRootAdmin: Boolean(employee.isRootAdmin),
    isDeleted: Boolean(employee.isDeleted),
    lastLoginAt: employee.lastLoginAt ?? null,
    failedLoginAttempts: employee.failedLoginAttempts ?? 0, // EMP-F11 / EMP-U18
    lockoutUntil: employee.lockoutUntil ?? null,
    isLockedOut,
    lockoutRemainingMinutes: isLockedOut
      ? Math.max(1, Math.ceil((new Date(employee.lockoutUntil).getTime() - Date.now()) / 60000))
      : 0,
    version: employee.__v ?? employee.version ?? 0
  };
}
export function toEmployeePrivateDto(employee, context, { revealPassword = false } = {}) {
  const result = { employee: toEmployeeDto(employee) };
  if (revealPassword && hasPermission(context, AUTH_PERMISSIONS.PASSWORD_VIEW))
    result.passwordPlainText = employee.passwordPlainText;
  return result;
}
export function toDeviceDto(device) {
  return {
    id: id(device),
    employeeId: id(device.employeeId),
    name: device.name ?? null,
    browser: device.browser ?? null,
    os: device.os ?? null,
    status: device.status,
    fingerprintHash: device.fingerprintHash ?? null, // EMP-F17 & EMP-S13: Fingerprint for admin device decisions
    firstSeenAt: device.firstSeenAt,
    lastSeenAt: device.lastSeenAt,
    lastLoginAt: device.lastLoginAt ?? null,
    attemptCount: device.attemptCount,
    version: device.version ?? 0
  };
}

// EMP-C04: Single-pass linear O(N) loop reducing memory allocations and GC churn
export function toSidebarPermissions(permissionRows = [], pageRows = []) {
  const visibility = new Map();
  for (let i = 0; i < pageRows.length; i++) {
    const page = pageRows[i];
    visibility.set(page.pageKey, page.visible);
  }

  const denied = new Set();
  const allowed = [];
  for (let i = 0; i < permissionRows.length; i++) {
    const row = permissionRows[i];
    if (row.effect === 'DENY') {
      denied.add(row.key);
    } else {
      allowed.push(row);
    }
  }

  const grouped = new Map();
  for (let i = 0; i < allowed.length; i++) {
    const row = allowed[i];
    if (denied.has(row.key)) continue;
    let actionsSet = grouped.get(row.pageKey);
    if (!actionsSet) {
      actionsSet = new Set();
      grouped.set(row.pageKey, actionsSet);
    }
    if (row.action) actionsSet.add(row.action);
  }

  const result = [];
  for (const [pageKey, actionsSet] of grouped.entries()) {
    const isVisible = visibility.get(pageKey) ?? true;
    if (isVisible) {
      result.push({
        pageKey,
        visible: true,
        actions: [...actionsSet].sort()
      });
    }
  }
  return result;
}

// EMP-S13: Centralized sanitization ensuring passwords and internal hashes never leak
export function sanitizeEmployeeForPublic(employee) {
  if (!employee) return null;
  const dto = typeof employee.toObject === 'function' ? employee.toObject() : { ...employee };
  delete dto.passwordPlainText;
  delete dto.financialIntegrityHash;
  delete dto.__v;
  return toEmployeeDto(dto);
}
