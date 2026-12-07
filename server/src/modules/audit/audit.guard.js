import { ApiError } from '../../platform/http/api-error.js';
import { AUTH_PERMISSIONS } from '../../shared/constants/auth.constants.js';

/**
 * AUD-F18: Sovereign Audit RBAC & Security Guard
 * Enforces strict permission barriers around the audit ledger.
 */

export function assertCanReadAudit(userPermissions = []) {
  const perms = Array.isArray(userPermissions) ? userPermissions : [];
  if (!perms.includes(AUTH_PERMISSIONS.AUDIT_READ) && !perms.includes('*') && !perms.includes('admin')) {
    throw new ApiError({
      code: 'AUDIT_FORBIDDEN',
      status: 403,
      messageAr: 'ليس لديك صلاحية لعرض سجل الأحداث والرقابة التراكمية'
    });
  }
  return true;
}

export function assertCanExportAudit(userPermissions = []) {
  const perms = Array.isArray(userPermissions) ? userPermissions : [];
  if (!perms.includes(AUTH_PERMISSIONS.AUDIT_EXPORT) && !perms.includes('*') && !perms.includes('admin')) {
    throw new ApiError({
      code: 'AUDIT_EXPORT_FORBIDDEN',
      status: 403,
      messageAr: 'ليس لديك صلاحية لتصدير تقارير سجل الأحداث'
    });
  }
  return true;
}

export function assertCanPurgeAudit(userPermissions = []) {
  const perms = Array.isArray(userPermissions) ? userPermissions : [];
  if (!perms.includes('audit.purge') && !perms.includes('*') && !perms.includes('admin')) {
    throw new ApiError({
      code: 'AUDIT_PURGE_FORBIDDEN',
      status: 403,
      messageAr: 'عملية تنظيف سجلات التدقيق تقتصر على المدير السيادي فقط'
    });
  }
  return true;
}
