import { runInTransaction } from '../../platform/database/transaction.js';
import { ApiError } from '../../platform/http/api-error.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { nextEmployeeEventSequence } from './employee-event-sequence.js';
import { AuthSession, Employee, Permission, Role, RolePermission } from './employee.models.js';
import { clearPermissionCache } from './permission.service.js';
import { invalidateRolesQueryCache } from './employee.queries.js';

const defaults = { AuthSession, Employee, Permission, Role, RolePermission };
const EMPLOYEES_PAGE_KEY = 'employees';

function isSystemAdminRole(role) {
  return role?.name === 'Admin' && role?.isSystem === true;
}

function assertEmployeesModulePermissionsAreAdminOnly(role, permissions) {
  if (!isSystemAdminRole(role) && permissions.some((permission) => permission.pageKey === EMPLOYEES_PAGE_KEY))
    throw new ApiError({
      code: 'EMPLOYEES_MODULE_ADMIN_ONLY',
      status: 422,
      messageAr: 'لا يمكن منح صلاحيات قسم الموظفين إلا لمدير النظام'
    });
}

export async function ensureSystemRoles(context = {}) {
  const model = context.models?.Role ?? Role;
  const result = await model.bulkWrite(
    [
      { updateOne: { filter: { name: 'Admin' }, update: { $setOnInsert: { name: 'Admin', level: 100, description: 'مدير النظام', isSystem: true } }, upsert: true } },
      { updateOne: { filter: { name: 'Employee' }, update: { $setOnInsert: { name: 'Employee', level: 10, description: 'موظف', isSystem: true } }, upsert: true } }
    ],
    { ordered: false }
  );
  return { created: result.upsertedCount ?? 0 };
}
async function recordRoleChange(role, action, context) {
  await writeAudit(
    {
      eventType: `ROLE_${action}`,
      category: 'SECURITY',
      module: 'employees',
      action,
      actor: { type: context.actorType, id: context.actorId },
      entity: { type: 'Role', id: role._id },
      result: 'SUCCESS',
      severity: 'WARNING',
      requestId: context.requestId
    },
    context
  );
  await enqueueDomainEvent(
    {
      aggregateType: 'Role',
      aggregateId: String(role._id),
      eventType: `role.${action.toLowerCase()}`,
      payload: { roleId: String(role._id) },
      sequence: action === 'CREATED' ? 1 : role.eventSequence
    },
    context
  );
  // EMP-C08: Evict permission cache on any role mutation
  clearPermissionCache();
}
async function resolveCatalog(keys, models, session) {
  const unique = [...new Set(keys)];
  const permissions = await models.Permission.find({ key: { $in: unique } }).session(session);
  if (permissions.length !== unique.length)
    throw new ApiError({
      code: 'UNKNOWN_PERMISSION',
      status: 422,
      messageAr: 'توجد صلاحية غير معرفة'
    });
  return permissions;
}
export async function createRole(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      if (input.level >= 100 || input.name.trim().toLowerCase() === 'admin') throw new ApiError({ code: 'RESERVED_ADMIN_ROLE', status: 403, messageAr: 'دور المدير محجوز للنظام' });
      const permissions = await resolveCatalog(input.permissionKeys, models, tx.session);
      if (permissions.some((permission) => permission.pageKey === EMPLOYEES_PAGE_KEY))
        throw new ApiError({
          code: 'EMPLOYEES_MODULE_ADMIN_ONLY',
          status: 422,
          messageAr: 'لا يمكن إنشاء دور جديد بصلاحيات قسم الموظفين'
        });
      const [role] = await models.Role.create(
        [{ name: input.name, level: input.level, description: input.description, isSystem: false, eventSequence: 1 }],
        { session: tx.session }
      );
      if (permissions.length)
        await models.RolePermission.insertMany(
          permissions.map((permission) => ({ roleId: role._id, permissionId: permission._id })),
          { session: tx.session }
        );
      await recordRoleChange(role, 'CREATED', { ...context, ...tx });
      invalidateRolesQueryCache();
      return { role, permissions };
    },
    context,
    context.transactionOptions
  );
}
export async function replaceRolePermissions(roleId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const role = await models.Role.findOne({
        _id: roleId,
        version: input.expectedVersion
      }).session(tx.session);
      if (!role)
        throw new ApiError({
          code: 'ROLE_VERSION_CONFLICT',
          status: 409,
          messageAr: 'الدور غير موجود أو تم تعديله'
        });
      const permissions = await resolveCatalog(input.permissionKeys, models, tx.session);
      assertEmployeesModulePermissionsAreAdminOnly(role, permissions);
      await models.RolePermission.deleteMany({ roleId }, { session: tx.session });
      if (permissions.length)
        await models.RolePermission.insertMany(
          permissions.map((permission) => ({ roleId, permissionId: permission._id })),
          { session: tx.session }
        );
      role.eventSequence = nextEmployeeEventSequence(role);
      await role.save({ session: tx.session });
      const employees = await models.Employee.find({ roleId })
        .select('_id permissionsVersion')
        .session(tx.session);
      const employeeIds = employees.map((employee) => employee._id);
      await models.Employee.updateMany(
        { _id: { $in: employeeIds } },
        { $inc: { permissionsVersion: 1 } },
        { session: tx.session }
      );
      await models.AuthSession.updateMany(
        { employeeId: { $in: employeeIds }, revokedAt: null },
        {
          $set: {
            revokedAt: new Date(),
            revokeReason: 'ROLE_PERMISSIONS_CHANGED',
            revokedBy: context.actorId
          }
        },
        { session: tx.session }
      );
      await recordRoleChange(role, 'PERMISSIONS_REPLACED', { ...context, ...tx });
      invalidateRolesQueryCache();
      return { role, permissions, affectedEmployees: employeeIds.length };
    },
    context,
    context.transactionOptions
  );
}

export async function updateRole(roleId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const role = await models.Role.findOne({
        _id: roleId,
        version: input.expectedVersion
      }).session(tx.session);
      if (!role)
        throw new ApiError({
          code: 'ROLE_VERSION_CONFLICT',
          status: 409,
          messageAr: 'الدور غير موجود أو تم تعديله'
        });
      if (role.isSystem && input.name && input.name !== role.name)
        throw new ApiError({
          code: 'SYSTEM_ROLE_NAME_LOCKED',
          status: 409,
          messageAr: 'لا يمكن تغيير اسم الدور الأساسي'
        });
      if ((input.level !== undefined && (role.isSystem ? input.level !== role.level : input.level >= 100)) || (!role.isSystem && input.name?.trim().toLowerCase() === 'admin')) throw new ApiError({ code: 'RESERVED_ADMIN_ROLE', status: 403, messageAr: 'لا يمكن تغيير امتيازات الدور الأساسي' });
      for (const key of ['name', 'level', 'description'])
        if (input[key] !== undefined) role[key] = input[key];
      role.eventSequence = nextEmployeeEventSequence(role);
      await role.save({ session: tx.session });
      await recordRoleChange(role, 'UPDATED', { ...context, ...tx });
      invalidateRolesQueryCache();
      return { role };
    },
    context,
    context.transactionOptions
  );
}

export async function listRoles(context = {}) {
  const models = context.models ?? defaults;
  const [roles, permissions, links] = await Promise.all([
    models.Role.find({}).sort({ level: -1, name: 1 }).lean(),
    models.Permission.find({}).sort({ pageKey: 1, action: 1 }).lean(),
    models.RolePermission.find({}).lean()
  ]);
  const byId = new Map(permissions.map((permission) => [String(permission._id), permission.key]));

  // EMP-C02: Pre-aggregate links by roleId in O(L) instead of nested O(R * L) scan
  const rolePermissionsMap = new Map();
  for (const link of links) {
    const rId = String(link.roleId);
    const key = byId.get(String(link.permissionId));
    if (key) {
      let list = rolePermissionsMap.get(rId);
      if (!list) {
        list = [];
        rolePermissionsMap.set(rId, list);
      }
      list.push(key);
    }
  }

  return roles.map((role) => ({
    id: String(role._id),
    name: role.name,
    level: role.level,
    description: role.description ?? '',
    isSystem: Boolean(role.isSystem),
    version: role.version ?? 0,
    permissions: rolePermissionsMap.get(String(role._id)) ?? []
  }));
}

export async function listPermissions(context = {}) {
  const models = context.models ?? defaults;
  return models.Permission.find({}).sort({ pageKey: 1, action: 1 }).lean();
}
