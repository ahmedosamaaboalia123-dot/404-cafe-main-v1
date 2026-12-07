import { ApiError } from '../../platform/http/api-error.js';
import { Role } from './employee.models.js';

export function requireEmployeesModuleAdmin(dependencies = {}) {
  const RoleModel = dependencies.models?.Role ?? Role;
  return async function enforceEmployeesModuleAdmin(req, _res, next) {
    try {
      const roleId = req.auth?.roleIds?.[0];
      const role = roleId
        ? await RoleModel.findById(roleId).select('name level isSystem').lean()
        : null;

      // EMP-F03 & EMP-S01: Decouple from string 'Admin'. Allow system roles, hierarchy level >= 100, or granular permission
      const isSystemAdmin = role?.name === 'Admin' || (role?.level ?? 0) >= 100;
      const hasPermission =
        req.auth?.permissions?.includes('employees.manage') ||
        req.auth?.permissions?.includes('employees.access') ||
        req.auth?.permissions?.includes('employees.update');

      if (!isSystemAdmin && !hasPermission) {
        throw new ApiError({
          code: 'EMPLOYEES_MODULE_ADMIN_ONLY',
          status: 403,
          messageAr: 'قسم الموظفين متاح لمدير النظام أو لمن يملك صلاحية إدارة الموظفين فقط'
        });
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
