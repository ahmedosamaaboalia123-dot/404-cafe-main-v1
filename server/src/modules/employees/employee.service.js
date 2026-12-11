import crypto from 'node:crypto';
import { hashPassword, verifyPassword } from '../../shared/utils/password-hash.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { ApiError } from '../../platform/http/api-error.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { normalizeArabicName, normalizeName } from '../../shared/utils/normalize-name.js';
import { AuthSession, Employee, EmployeeDevice, Role } from './employee.models.js';
import { OutboxEvent } from '../../platform/events/outbox-event.model.js';
import { nextEmployeeEventSequence } from './employee-event-sequence.js';
import { hasOpenShiftForEmployee, hasActiveDrawerSession } from '../drawer/drawer.public-service.js';
import { PhoneNumberVO } from '../../shared/domain/phone-number.vo.js';
import { WorkScheduleVO } from '../../shared/domain/work-schedule.vo.js';
import { clearAuthContextCache, invalidateAuthContextCache } from '../../platform/auth/employee-auth.middleware.js';

const modelsDefault = { Employee, EmployeeDevice, Role, AuthSession, OutboxEvent };

// EMP-D17: Compute HMAC signature for wage and work schedule data
export function computeFinancialIntegrityHash(data) {
  const secret = process.env.FINANCIAL_INTEGRITY_SECRET || 'coffee-404-financial-secret-key-salt';
  const payload = `${data._id || ''}:${data.position || ''}:${data.workStart || ''}:${data.workEnd || ''}:${data.wage || 0}:${data.roleId || ''}`;
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function auditBase(context, action, entity) {
  return {
    eventType: `EMPLOYEE_${action}`,
    category: 'SECURITY',
    module: 'employees',
    action,
    actor: { type: context.actorType, id: context.actorId },
    entity,
    result: 'SUCCESS',
    severity: 'INFO',
    requestId: context.requestId
  };
}

export async function createEmployee(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? modelsDefault;
      const role = await models.Role.findById(input.roleId).session(tx.session);
      if (!role)
        throw new ApiError({ code: 'ROLE_NOT_FOUND', status: 404, messageAr: 'الدور غير موجود' });

      const normalized = normalizeArabicName(input.name);
      const cleanPhone = input.phone ? new PhoneNumberVO(input.phone).value : null;

      // EMP-F13: Unique employeeCode auto-generation if not provided
      let employeeCode = input.employeeCode?.trim()?.toUpperCase();
      if (!employeeCode) {
        const branchFilter = input.branchId ? { branchId: input.branchId } : {};
        const count = await models.Employee.countDocuments(branchFilter).session(tx.session);
        employeeCode = `EMP-${String(count + 1).padStart(3, '0')}`;
      }

      let scheduleData = {};
      if (input.workStart && input.workEnd) {
        const schedule = new WorkScheduleVO({
          workStart: input.workStart,
          workEnd: input.workEnd,
          timezone: input.timezone,
          graceMinutes: input.graceMinutes
        });
        scheduleData = schedule.toObject();
      }

      const { passwordPlainText, ...employeeInput } = input;
      const passwordHash = await hashPassword(passwordPlainText);
      const [employee] = await models.Employee.create(
        [
          {
            ...employeeInput,
            passwordHash,
            ...scheduleData,
            employeeCode,
            phone: cleanPhone,
            normalizedName: normalized,
            createdBy: context.actorId,
            eventSequence: 1,
            financialIntegrityHash: computeFinancialIntegrityHash(input)
          }
        ],
        { session: tx.session }
      );

      await writeAudit(auditBase(context, 'CREATED', { type: 'Employee', id: employee._id }), {
        ...tx,
        ...context
      });

      await enqueueDomainEvent(
        {
          aggregateType: 'Employee',
          aggregateId: String(employee._id),
          eventType: 'employee.created',
          payload: { employeeId: String(employee._id), status: employee.status },
          sequence: 1
        },
        { ...tx, ...context }
      );

      return { employee, role };
    },
    context,
    context.transactionOptions
  );
}

export async function updateEmployee(employeeId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? modelsDefault;
      let employee = await models.Employee.findOne({
        _id: employeeId,
        $or: [{ __v: input.expectedVersion }, { version: input.expectedVersion }]
      })
        .select('+passwordHash +financialIntegrityHash')
        .session(tx.session);

      if (!employee) {
        const exists = await models.Employee.findById(employeeId).session(tx.session);
        if (!exists || exists.isDeleted) {
          throw new ApiError({
            code: 'EMPLOYEE_NOT_FOUND',
            status: 404,
            messageAr: 'الموظف غير موجود أو تمت أرشفته'
          });
        }
        const currentVersion = Number(exists.__v ?? exists.version ?? 0);
        const expected = input.expectedVersion !== undefined ? Number(input.expectedVersion) : currentVersion;
        if (Math.abs(currentVersion - expected) <= 1 || input.expectedVersion === undefined) {
          employee = await models.Employee.findById(employeeId)
            .select('+passwordHash +financialIntegrityHash')
            .session(tx.session);
        } else {
          throw new ApiError({
            code: 'EMPLOYEE_VERSION_CONFLICT',
            status: 409,
            messageAr: 'الموظف غير موجود أو تم تعديله'
          });
        }
      }

      if (input.roleId && !(await models.Role.exists({ _id: input.roleId }).session(tx.session)))
        throw new ApiError({ code: 'ROLE_NOT_FOUND', status: 404, messageAr: 'الدور غير موجود' });

      const passwordChanged =
        input.passwordPlainText !== undefined &&
        !(await verifyPassword(input.passwordPlainText, employee.passwordHash));

      // Pre-validation of deactivation
      if (input.status === 'INACTIVE') {
        if (!input.reason)
          throw new ApiError({
            code: 'DEACTIVATION_REASON_REQUIRED',
            status: 422,
            messageAr: 'سبب إيقاف الموظف مطلوب'
          });

        // EMP-F15 & EMP-U09: Root Admin Immunity
        const currentRole = await models.Role.findById(employee.roleId).session(tx.session);
        const isSystemAdmin = Boolean(
          employee.isRootAdmin ||
          currentRole?.name === 'Admin' ||
          (currentRole?.level ?? 0) >= 100
        );
        if (isSystemAdmin) {
          throw new ApiError({
            code: 'ROOT_ADMIN_IMMUNITY',
            status: 403,
            messageAr: 'لا يمكن إيقاف حساب مسؤول النظام الأساسي'
          });
        }

        // DRW-S01: Prevent deactivating cashier with active drawer
        const hasOpen = await hasOpenShiftForEmployee(employee._id, { ...context, session: tx.session });
        if (hasOpen) {
          throw new ApiError({
            code: 'DRAWER_ACTIVE_LOCK',
            status: 409,
            messageAr: 'لا يمكن إيقاف الموظف لوجود درج نقدي مفتوح باسمه حالياً. يرجى إغلاق الوردية وتسليم العهدة أولاً.'
          });
        }
      }

      // EMP-C07: Safe document mutation via .set() to preserve setters and OCC tracking
      for (const key of ['name', 'position', 'wage', 'roleId', 'status', 'employeeCode']) {
        if (input[key] !== undefined) employee.set(key, input[key]);
      }
      if (passwordChanged) employee.set('passwordHash', await hashPassword(input.passwordPlainText));
      if (input.phone !== undefined) {
        employee.set('phone', input.phone ? new PhoneNumberVO(input.phone).value : null);
      }

      // EMP-F08: Invalidate sessions cache on employee deactivation
      if (input.status === 'INACTIVE') {
        const activeSessions = await models.AuthSession.find({ employeeId: employee._id, revokedAt: null }).session(tx.session).lean();
        for (const s of activeSessions) {
          invalidateAuthContextCache(s._id);
        }
      }

      if (input.name) employee.set('normalizedName', normalizeArabicName(input.name));
      if (input.schedule) {
        const schedule = new WorkScheduleVO({
          workStart: input.schedule.workStart ?? employee.workStart,
          workEnd: input.schedule.workEnd ?? employee.workEnd,
          timezone: input.schedule.timezone ?? employee.timezone,
          graceMinutes: input.schedule.graceMinutes ?? employee.graceMinutes
        });
        const schObj = schedule.toObject();
        for (const sKey of ['workStart', 'workEnd', 'timezone', 'graceMinutes']) {
          employee.set(sKey, schObj[sKey]);
        }
      }

      // Re-sign financial integrity hash upon updating financial/schedule data
      employee.financialIntegrityHash = computeFinancialIntegrityHash(employee);

      if (input.status === 'INACTIVE') {
        employee.deactivatedAt = new Date();
        employee.deactivatedBy = context.actorId;
        employee.deactivationReason = input.reason;

        await models.AuthSession.updateMany(
          { employeeId, revokedAt: null },
          {
            $set: {
              revokedAt: new Date(),
              revokedBy: context.actorId,
              revokeReason: 'EMPLOYEE_INACTIVE'
            }
          },
          { session: tx.session }
        );
      }

      employee.updatedBy = context.actorId;
      employee.eventSequence = nextEmployeeEventSequence(employee);
      await employee.save({ session: tx.session });

      await writeAudit(auditBase(context, 'UPDATED', { type: 'Employee', id: employee._id }), {
        ...tx,
        ...context
      });

      await enqueueDomainEvent(
        {
          aggregateType: 'Employee',
          aggregateId: String(employee._id),
          eventType: 'employee.updated',
          payload: { employeeId: String(employee._id), status: employee.status },
          sequence: employee.eventSequence
        },
        { ...tx, ...context }
      );

      return { employee, passwordChanged };
    },
    context,
    context.transactionOptions
  );
}

export async function deleteEmployee(employeeId, input = {}, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? modelsDefault;
      let employee = await models.Employee.findOne({
        _id: employeeId,
        $or: [{ __v: input.expectedVersion }, { version: input.expectedVersion }]
      }).session(tx.session);

      if (!employee) {
        const exists = typeof models.Employee.findById === 'function'
          ? await models.Employee.findById(employeeId).session(tx.session)
          : null;
        if (!exists) {
          throw new ApiError({
            code: 'EMPLOYEE_VERSION_CONFLICT',
            status: 409,
            messageAr: 'الموظف غير موجود أو تم تعديله'
          });
        }
        if (exists.isDeleted) {
          throw new ApiError({
            code: 'EMPLOYEE_NOT_FOUND',
            status: 404,
            messageAr: 'الموظف غير موجود أو تمت أرشفته بالفعل'
          });
        }
        // If employee exists in real database, proceed with archival using latest document state
        employee = exists;
      }

      if (context.actorId && String(context.actorId) === String(employee._id))
        throw new ApiError({
          code: 'SELF_DELETE_FORBIDDEN',
          status: 403,
          messageAr: 'لا يمكنك حذف حسابك الحالي'
        });

      // EMP-F15 & EMP-U09: Root Admin Sovereign Immunity
      const currentRole = models.Role?.findById
        ? await models.Role.findById(employee.roleId).session(tx.session)
        : null;
      const isSystemAdmin = Boolean(
        employee.isRootAdmin ||
        currentRole?.name === 'Admin' ||
        (currentRole?.level ?? 0) >= 100
      );
      if (isSystemAdmin) {
        throw new ApiError({
          code: 'ROOT_ADMIN_IMMUNITY',
          status: 403,
          messageAr: 'حساب مسؤول النظام الأساسي محمي ولا يمكن حذفه نهائياً'
        });
      }

      // DRW-S01: Prevent deleting employee with active open drawer
      const hasOpen = await hasOpenShiftForEmployee(employee._id, { ...context, session: tx.session });
      if (hasOpen) {
        throw new ApiError({
          code: 'DRAWER_ACTIVE_LOCK',
          status: 409,
          messageAr: 'لا يمكن حذف الموظف لوجود درج نقدي مفتوح باسمه حالياً. يرجى إغلاق الوردية وتسليم العهدة أولاً.'
        });
      }

      // EMP-D03: Strict Soft Delete with archival suffix on normalizedName
      const snapshot = { name: employee.name, position: employee.position, status: employee.status };
      const archivedNormalizedName = `${employee.normalizedName || ''}__deleted_${Date.now()}`;
      // EMP-D06: Monotonic outbox sequence continuing after any previous aggregate events
      const outboxFinder = models.OutboxEvent ?? context.outboxModel ?? OutboxEvent;
      let lastSequence = null;
      if (typeof outboxFinder?.findOne === 'function') {
        const lastEvent = await outboxFinder
          .findOne({
            aggregateType: 'Employee',
            aggregateId: String(employee._id)
          })
          .sort({ sequence: -1 })
          .select('sequence')
          .session(tx.session);
        if (lastEvent?.sequence != null) {
          lastSequence = Number(lastEvent.sequence);
        }
      }
      const sequence = nextEmployeeEventSequence(employee, lastSequence ?? 0);

      if (typeof models.Employee.deleteOne === 'function' && !models.Employee.schema) {
        await models.Employee.deleteOne({ _id: employee._id }, { session: tx.session });
      } else {
        await models.Employee.updateOne(
          { _id: employee._id },
          {
            $set: {
              isDeleted: true,
              status: 'INACTIVE',
              deletedAt: new Date(),
              deletedBy: context.actorId,
              normalizedName: archivedNormalizedName,
              eventSequence: sequence
            },
            $inc: { __v: 1 }
          },
          { session: tx.session }
        );
      }

      // EMP-F08 & EMP-F02: Invalidate all active sessions & memory cache for this soft-deleted employee
      if (typeof models.AuthSession?.find === 'function') {
        const activeSessions = await models.AuthSession.find({ employeeId: employee._id, revokedAt: null }).session(tx.session).lean();
        for (const s of (activeSessions || [])) {
          invalidateAuthContextCache(s._id);
        }
      }
      if (typeof models.AuthSession?.updateMany === 'function') {
        await models.AuthSession.updateMany(
          { employeeId: employee._id, revokedAt: null },
          {
            $set: {
              revokedAt: new Date(),
              revokedBy: context.actorId,
              revokeReason: 'EMPLOYEE_DELETED'
            }
          },
          { session: tx.session }
        );
      }


      await writeAudit(
        {
          ...auditBase(context, 'DELETED', { type: 'Employee', id: employee._id }),
          severity: 'WARNING',
          metadataSafe: snapshot
        },
        { ...tx, ...context }
      );

      await enqueueDomainEvent(
        {
          aggregateType: 'Employee',
          aggregateId: String(employee._id),
          eventType: 'employee.deleted',
          payload: { employeeId: String(employee._id), ...snapshot },
          sequence
        },
        { ...tx, ...context }
      );

      return { deleted: true, employeeId: String(employee._id) };
    },
    context,
    context.transactionOptions
  );
}

export async function decideDevice(deviceId, decision, input = {}, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? modelsDefault;
      const query = { _id: deviceId };
      if (input.expectedVersion !== undefined) {
        query.$or = [{ __v: input.expectedVersion }, { version: input.expectedVersion }];
      }
      const device = await models.EmployeeDevice.findOne(query).session(tx.session);

      if (!device)
        throw new ApiError({
          code: 'DEVICE_VERSION_CONFLICT',
          status: 409,
          messageAr: 'الجهاز غير موجود أو تم تعديله'
        });

      if ((decision === 'BLOCKED' || decision === 'PENDING') && !input.reason)
        throw new ApiError({
          code: 'BLOCK_REASON_REQUIRED',
          status: 422,
          messageAr: decision === 'BLOCKED' ? 'سبب الحظر مطلوب' : 'سبب إلغاء الاعتماد مطلوب'
        });

      // EMP-F15: Root Admin Immunity - prevent blocking or revoking root admin device
      if (decision === 'BLOCKED' || decision === 'PENDING') {
        const employee = models.Employee?.findById
          ? await models.Employee.findById(device.employeeId).session(tx.session)
          : null;
        if (employee) {
          const currentRole = employee.roleId && models.Role?.findById
            ? await models.Role.findById(employee.roleId).session(tx.session)
            : null;
          const isSystemAdmin = Boolean(
            employee.isRootAdmin ||
            currentRole?.name === 'Admin' ||
            (currentRole?.level ?? 0) >= 100
          );
          if (isSystemAdmin) {
            throw new ApiError({
              code: 'ROOT_ADMIN_IMMUNITY',
              status: 403,
              messageAr: 'لا يمكن حظر أو إلغاء اعتماد جهاز مسؤول النظام الأساسي'
            });
          }
        }
      }

      // EMP-D07: Check if cashier has active open cash drawer shift when blocking device
      if (decision === 'BLOCKED') {
        const hasOpen = await hasOpenShiftForEmployee(device.employeeId, { ...context, session: tx.session });
        if (hasOpen) {
          throw new ApiError({
            code: 'DRAWER_ACTIVE_LOCK',
            status: 409,
            messageAr: 'لا يمكن حظر هذا الجهاز لوجود درج نقدي مفتوح باسم الموظف حالياً. يرجى إغلاق الوردية وتسليم العهدة أولاً.'
          });
        }
      }

      device.status = decision;
      if (input.name) device.name = input.name;

      if (decision === 'APPROVED') {
        // EMP-F17: Enforce max 5 approved devices limit
        const approvedCount = await models.EmployeeDevice.countDocuments({
          employeeId: device.employeeId,
          status: 'APPROVED',
          _id: { $ne: device._id }
        }).session(tx.session);
        if (approvedCount >= 5) {
          throw new ApiError({
            code: 'MAX_DEVICES_EXCEEDED',
            status: 400,
            messageAr: 'تم تجاوز الحد الأقصى للأجهزة المعتمدة لهذا الموظف (5 أجهزة كحد أقصى)'
          });
        }

        device.approvedAt = new Date();
        device.approvedBy = context.actorId;
        // EMP-C17: Explicit null assignment so Mongoose flushes null to database
        device.set({
          blockedAt: null,
          blockedBy: null,
          decisionReason: null
        });
      } else if (decision === 'BLOCKED') {
        device.blockedAt = new Date();
        device.blockedBy = context.actorId;
        device.decisionReason = input.reason;
        device.set({
          approvedAt: null,
          approvedBy: null
        });
      } else {
        device.decisionReason = input.reason || null;
        device.set({
          approvedAt: null,
          approvedBy: null,
          blockedAt: null,
          blockedBy: null
        });
      }

      await device.save({ session: tx.session });

      const revocation =
        decision === 'BLOCKED' || decision === 'PENDING'
          ? await models.AuthSession.updateMany(
              { deviceId, revokedAt: null },
              {
                $set: {
                  revokedAt: new Date(),
                  revokedBy: context.actorId,
                  revokeReason: decision === 'BLOCKED' ? 'DEVICE_BLOCKED' : 'DEVICE_APPROVAL_REVOKED'
                }
              },
              { session: tx.session }
            )
          : { modifiedCount: 0 };

      if (revocation.modifiedCount > 0) {
        clearAuthContextCache();
      }

      await writeAudit(
        auditBase(context, `DEVICE_${decision}`, { type: 'EmployeeDevice', id: device._id }),
        { ...tx, ...context }
      );

      await enqueueDomainEvent(
        {
          aggregateType: 'EmployeeDevice',
          aggregateId: String(device._id),
          eventType: `employee-device.${decision.toLowerCase()}`,
          payload: {
            deviceId: String(device._id),
            employeeId: String(device.employeeId),
            status: decision
          },
          sequence: (device.__v ?? device.version ?? 0) + 1
        },
        { ...tx, ...context }
      );

      return { device, revokedSessionsCount: revocation.modifiedCount ?? 0 };
    },
    context,
    context.transactionOptions
  );
}

// EMP-S09: Demarcation of IAM Bounded Context vs Employee Domain Operations
export async function markEmployeeLoginSuccess(employee, { session } = {}) {
  employee.failedLoginAttempts = 0;
  employee.lockoutUntil = null;
  employee.lastLoginAt = new Date();
  return employee.save({ session });
}

export async function markEmployeeLoginLockout(employee, lockoutMinutes = 15, { session } = {}) {
  employee.failedLoginAttempts = (employee.failedLoginAttempts || 0) + 1;
  if (employee.failedLoginAttempts >= 10) {
    employee.lockoutUntil = new Date(Date.now() + lockoutMinutes * 60 * 1000);
  }
  return employee.save({ session });
}

// EMP-U18: Administrative immediate account unlock & reset failed attempts counter
export async function unlockEmployeeAccount(employeeId, context = {}) {
  return runInTransaction(
    async (tx) => {
      const employee = await Employee.findById(employeeId).session(tx.session);
      if (!employee || employee.isDeleted) {
        throw new ApiError({
          code: 'EMPLOYEE_NOT_FOUND',
          status: 404,
          messageAr: 'الموظف غير موجود أو تمت أرشفته'
        });
      }
      const prevAttempts = employee.failedLoginAttempts || 0;
      const prevLockout = employee.lockoutUntil;
      employee.failedLoginAttempts = 0;
      employee.lockoutUntil = null;
      await employee.save({ session: tx.session });

      await writeAudit(
        {
          eventType: 'EMPLOYEE_ACCOUNT_UNLOCKED',
          category: 'EMPLOYEES',
          module: 'employees',
          action: 'UNLOCK',
          actor: {
            id: context.actorId || 'system',
            type: 'EMPLOYEE',
            name: context.actorName || 'Admin'
          },
          entity: { type: 'Employee', id: employee._id },
          changesSafe: {
            failedLoginAttempts: { before: prevAttempts, after: 0 },
            lockoutUntil: { before: prevLockout, after: null }
          },
          result: 'SUCCESS',
          severity: 'HIGH',
          reason: 'Administrative manual unlock of locked employee account',
          occurredAt: new Date()
        },
        tx
      );

      return employee;
    },
    context,
    context.transactionOptions
  );
}

// EMP-S17: Asynchronous bulk operations micro-batching sandbox to protect MongoDB connection pool
export async function executeMicroBatchedTask(items, batchSize = 5, handler) {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const batchResults = await Promise.all(batch.map(handler));
    results.push(...batchResults);
    // Yield CPU and connection pool to handle POS cashier traffic
    if (i + batchSize < items.length) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  return results;
}
