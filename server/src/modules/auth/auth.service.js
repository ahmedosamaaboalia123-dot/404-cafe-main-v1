import { randomUUID } from 'node:crypto';
import { verifyPassword } from '../../shared/utils/password-hash.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { hashToken, createOpaqueToken, signAccessToken, accessTokenKeyOptions } from '../../shared/utils/hash-token.js';
import { normalizeName } from '../../shared/utils/normalize-name.js';
import { ApiError } from '../../platform/http/api-error.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import {
  DEVICE_STATUS,
  EMPLOYEE_STATUS,
  LOGIN_RESULT
} from '../../shared/constants/auth.constants.js';
import {
  AuthSession,
  Employee,
  EmployeeDevice,
  LoginAttempt,
  Role
} from '../employees/employee.models.js';
import { resolveEmployeePermissions } from '../employees/permission.service.js';
import { toEmployeeDto, toSidebarPermissions } from '../employees/employee.mapper.js';
import { markEmployeeLoginSuccess } from '../employees/employee.service.js';
import { clearAuthContextCache, isSessionIdentityValid } from '../../platform/auth/employee-auth.middleware.js';

const defaults = { AuthSession, Employee, EmployeeDevice, LoginAttempt, Role };

async function recordAttempt(models, data, context) {
  await models.LoginAttempt.create(
    [{ ...data, ip: context.ip, requestId: context.requestId, occurredAt: new Date() }],
    { session: context.session }
  );
}

async function issueSession(employee, device, context) {
  if (!employee || employee.isDeleted || employee.status !== EMPLOYEE_STATUS.ACTIVE ||
      !device || device.status !== DEVICE_STATUS.APPROVED || String(device.employeeId) !== String(employee._id)) {
    throw new ApiError({ code: 'SESSION_STALE', status: 401, messageAr: 'الجلسة غير صالحة' });
  }
  const models = context.models ?? defaults;
  const refreshToken = createOpaqueToken();
  const refreshTtlMs =
    context.config.auth.refreshTtlMs ??
    (context.config.auth.refreshTtlHours != null
      ? context.config.auth.refreshTtlHours * 3_600_000
      : context.config.auth.refreshTtlDays * 86_400_000);
  const expiresAt = new Date(Date.now() + refreshTtlMs);

  // EMP-D01: Supersede previous active sessions on the SAME device (allows approved multi-device access without kicking other devices out)
  await models.AuthSession.updateMany(
    { employeeId: employee._id, deviceId: device._id, revokedAt: null },
    {
      $set: {
        revokedAt: new Date(),
        revokedBy: employee._id,
        revokeReason: 'CONCURRENT_LOGIN_SUPERSEDED'
      }
    },
    { session: context.session }
  );

  const [session] = await models.AuthSession.create(
    [
      {
        employeeId: employee._id,
        deviceId: device._id,
        refreshTokenHash: hashToken(refreshToken),
        familyId: context.sessionFamilyId ?? randomUUID(),
        permissionsVersion: employee.permissionsVersion,
        expiresAt,
        revokedAt: null,
        ip: context.ip,
        userAgent: context.userAgent
      }
    ],
    { session: context.session }
  );

  const accessToken = signAccessToken(
    {
      sub: String(employee._id),
      sid: String(session._id),
      did: String(device._id),
      pv: employee.permissionsVersion
    },
    context.config.auth.accessSecret,
    context.config.auth.accessTtlSeconds,
    Date.now(),
    accessTokenKeyOptions(context.config.auth)
  );

  return { accessToken, refreshToken, expiresIn: context.config.auth.accessTtlSeconds, session };
}

export async function login(input, context) {
  const result = await runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const normalizedLoginName = normalizeName(input.name);
      const employee = await models.Employee.findOne({ normalizedName: normalizedLoginName })
        .select('+passwordHash +financialIntegrityHash')
        .session(tx.session);
      const fingerprintHash = hashToken(input.fingerprint);

      // EMP-F11: Check if account is temporarily locked due to 10 consecutive failed attempts
      if (employee?.lockoutUntil && employee.lockoutUntil > new Date()) {
        const remainingMinutes = Math.max(1, Math.ceil((employee.lockoutUntil.getTime() - Date.now()) / 60000));
        await recordAttempt(
          models,
          {
            employeeId: employee._id,
            normalizedLoginName,
            fingerprintHash,
            result: 'ACCOUNT_LOCKED_10_ATTEMPTS'
          },
          { ...context, ...tx }
        );
        return {
          failure: new ApiError({
            code: 'ACCOUNT_LOCKED',
            status: 403,
            messageAr: `تم قفل الحساب مؤقتاً لتكرار محاولات الدخول الخاطئة (10 محاولات). يرجى المحاولة بعد ${remainingMinutes} دقيقة أو مراجعة الإدارة.`
          })
        };
      }

      // G07: only a versioned salted password hash can authorize a login.
      const passwordValid = await verifyPassword(input.password, employee?.passwordHash);
      if (!employee || !passwordValid) {
        if (employee) {
          // EMP-D02: Atomic increment of failed attempts to prevent concurrent race conditions
          const updatedEmployee = await models.Employee.findByIdAndUpdate(
            employee._id,
            { $inc: { failedLoginAttempts: 1 } },
            { new: true, session: tx.session }
          );
          if (updatedEmployee && updatedEmployee.failedLoginAttempts >= 10) {
            updatedEmployee.lockoutUntil = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes lockout
            await updatedEmployee.save({ session: tx.session });
            await writeAudit(
              {
                eventType: 'EMPLOYEE_ACCOUNT_LOCKED',
                category: 'SECURITY',
                module: 'employees',
                action: 'LOCKOUT',
                actor: { type: 'SYSTEM', id: employee._id },
                entity: { type: 'Employee', id: employee._id },
                result: 'LOCKED',
                severity: 'CRITICAL',
                requestId: context.requestId,
                metadataSafe: {
                  reason: '10_FAILED_LOGIN_ATTEMPTS',
                  ip: context.ip,
                  fingerprintHash,
                  lockoutMinutes: 15
                }
              },
              { ...tx, ...context }
            );
          }
        }

        await recordAttempt(
          models,
          {
            employeeId: employee?._id,
            normalizedLoginName,
            fingerprintHash,
            result: LOGIN_RESULT.INVALID_CREDENTIALS
          },
          { ...context, ...tx }
        );
        return {
          failure: new ApiError({
            code: 'INVALID_CREDENTIALS',
            status: 401,
            messageAr: 'الاسم أو كلمة المرور غير صحيحة'
          })
        };
      }

      if (employee.status !== EMPLOYEE_STATUS.ACTIVE || employee.isDeleted) {
        await recordAttempt(
          models,
          {
            employeeId: employee._id,
            normalizedLoginName,
            fingerprintHash,
            result: LOGIN_RESULT.EMPLOYEE_INACTIVE
          },
          { ...context, ...tx }
        );
        return {
          failure: new ApiError({
            code: 'EMPLOYEE_INACTIVE',
            status: 403,
            messageAr: 'حساب الموظف متوقف'
          })
        };
      }

      const loginRole = await models.Role.findById(employee.roleId).session(tx.session);
      const isAdminLogin =
        Boolean(employee.isRootAdmin) ||
        (loginRole !== null &&
          loginRole !== undefined &&
          (loginRole.name === 'Admin' || (loginRole.level ?? 0) >= 100));

      // EMP-D13: Cap devices to 5 per employee. Evict oldest pending/blocked device if exceeding 5
      const existingDevice = await models.EmployeeDevice.findOne({
        employeeId: employee._id,
        fingerprintHash
      }).session(tx.session);

      if (!existingDevice) {
        const deviceCount = await models.EmployeeDevice.countDocuments({ employeeId: employee._id }).session(tx.session);
        if (deviceCount >= 5) {
          const oldestEvictable = await models.EmployeeDevice.findOne({
            employeeId: employee._id,
            status: { $in: [DEVICE_STATUS.PENDING, DEVICE_STATUS.BLOCKED] }
          })
            .sort({ lastSeenAt: 1 })
            .session(tx.session);
          if (oldestEvictable) {
            await models.EmployeeDevice.deleteOne({ _id: oldestEvictable._id }).session(tx.session);
          }
        }
      }

      // EMP-D15: Atomic findOneAndUpdate with upsert to eliminate E11000 duplicate key race
      const device = await models.EmployeeDevice.findOneAndUpdate(
        { employeeId: employee._id, fingerprintHash },
        {
          $setOnInsert: {
            employeeId: employee._id,
            fingerprint: input.fingerprint,
            fingerprintHash,
            status: isAdminLogin ? DEVICE_STATUS.APPROVED : DEVICE_STATUS.PENDING,
            firstSeenAt: new Date(),
            name: input.device?.name || null,
            browser: input.device?.browser || null,
            os: input.device?.os || null
          },
          $set: {
            lastSeenAt: new Date(),
            userAgentSummary: context.userAgent
          },
          $inc: { attemptCount: 1 }
        },
        { upsert: true, new: true, session: tx.session }
      );

      if (isAdminLogin && device.status !== DEVICE_STATUS.APPROVED) {
        device.status = DEVICE_STATUS.APPROVED;
        device.approvedAt = new Date();
        // EMP-C17: Explicit null assignment
        device.set({
          blockedAt: null,
          blockedBy: null,
          decisionReason: null
        });
        await device.save({ session: tx.session });
      }

      if (device.status === DEVICE_STATUS.BLOCKED) {
        await recordAttempt(
          models,
          {
            employeeId: employee._id,
            normalizedLoginName,
            deviceId: device._id,
            fingerprintHash,
            result: LOGIN_RESULT.DEVICE_BLOCKED
          },
          { ...context, ...tx }
        );
        return {
          failure: new ApiError({
            code: 'DEVICE_BLOCKED',
            status: 403,
            messageAr: 'هذا الجهاز محظور'
          })
        };
      }

      if (device.status === DEVICE_STATUS.PENDING) {
        // EMP-S06: Enqueue Outbox domain event to alert managers in real-time
        await enqueueDomainEvent(
          {
            aggregateType: 'EmployeeDevice',
            aggregateId: String(device._id),
            eventType: 'employee-device.pending-approval',
            payload: {
              deviceId: String(device._id),
              employeeId: String(employee._id),
              employeeName: employee.name,
              deviceName: device.name || `${device.os} - ${device.browser}`,
              fingerprintHash,
              status: 'PENDING'
            },
            sequence: (device.__v ?? device.version ?? 0) + 1
          },
          { ...tx, ...context }
        );

        await recordAttempt(
          models,
          {
            employeeId: employee._id,
            normalizedLoginName,
            deviceId: device._id,
            fingerprintHash,
            result: LOGIN_RESULT.DEVICE_PENDING
          },
          { ...context, ...tx }
        );
        return {
          httpStatus: 202,
          status: 'DEVICE_APPROVAL_REQUIRED',
          deviceRequestId: String(device._id),
          pollAfterSeconds: 5
        };
      }

      const [role, resolved] = await Promise.all([
        models.Role.findById(employee.roleId).lean(),
        resolveEmployeePermissions(employee, { ...context, ...tx })
      ]);

      const auth = await issueSession(employee, device, { ...context, ...tx });

      // EMP-S03: Attendance is strictly manual via Header buttons.
      // Automatic attendanceCheckIn call has been completely removed.

      // EMP-S09: Decoupled domain update via markEmployeeLoginSuccess
      device.lastLoginAt = new Date();

      await Promise.all([
        markEmployeeLoginSuccess(employee, { session: tx.session }),
        device.save({ session: tx.session })
      ]);

      await recordAttempt(
        models,
        {
          employeeId: employee._id,
          normalizedLoginName,
          deviceId: device._id,
          fingerprintHash,
          result: LOGIN_RESULT.SUCCESS
        },
        { ...context, ...tx }
      );

      return {
        httpStatus: 200,
        employee: toEmployeeDto(employee),
        role: role ? { id: String(role._id), name: role.name } : null,
        permissions: toSidebarPermissions(resolved.rows, resolved.pages),
        permissionKeys: resolved.permissionKeys,
        notifications: { unreadCount: 0, items: [] },
        shift: null,
        currentAttendance: null, // EMP-S03: Manual header buttons handle attendance
        auth: {
          accessToken: auth.accessToken,
          refreshToken: auth.refreshToken,
          expiresIn: auth.expiresIn
        }
      };
    },
    context,
    context.transactionOptions
  );

  if (result.failure) throw result.failure;
  return result;
}

export async function refreshSession(refreshToken, context) {
  const result = await runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const hashedToken = hashToken(refreshToken);

      // EMP-D16: Query session by refreshTokenHash regardless of revokedAt to detect replay attacks
      const existingSession = await models.AuthSession.findOne({
        refreshTokenHash: hashedToken
      })
        .select('+refreshTokenHash')
        .session(tx.session);

      if (!existingSession)
        throw new ApiError({
          code: 'INVALID_REFRESH_TOKEN',
          status: 401,
          messageAr: 'جلسة التحديث غير صالحة'
        });

      const isRevoked = existingSession.revokedAt != null;

      // Multi-tab concurrent refresh grace window (30s): if this token was JUST rotated by another tab
      // of the same browser, return retryable 409 instead of falsely triggering TOKEN_THEFT_DETECTED.
      if (
        isRevoked &&
        existingSession.revokeReason === 'ROTATED' &&
        existingSession.expiresAt > new Date() &&
        Date.now() - new Date(existingSession.revokedAt).getTime() <= 30_000
      ) {
        throw new ApiError({
          code: 'REFRESH_IN_PROGRESS',
          status: 409,
          retryable: true,
          messageAr: 'جاري تحديث الجلسة من تبويب آخر، يرجى إعادة المحاولة'
        });
      }

      // Expired, logged-out and superseded credentials never revoke unrelated
      // sessions. A valid, rotated credential can only revoke its own lineage.
      if (isRevoked || existingSession.expiresAt <= new Date()) {
        const replay = isRevoked && existingSession.revokeReason === 'ROTATED' &&
          existingSession.expiresAt > new Date() && existingSession.familyId;
        if (replay) {
          await models.AuthSession.updateMany({
            employeeId: existingSession.employeeId, deviceId: existingSession.deviceId,
            familyId: existingSession.familyId, revokedAt: null
          }, { $set: { revokedAt: new Date(), revokeReason: 'TOKEN_REUSE_DETECTED' } }, { session: tx.session });
          await writeAudit({
            eventType: 'SECURITY_TOKEN_THEFT_DETECTED', category: 'SECURITY', module: 'auth',
            action: 'REVOKE_SESSION_FAMILY', actor: { type: 'SYSTEM', id: existingSession.employeeId },
            entity: { type: 'AuthSession', id: String(existingSession._id) },
            result: 'BREACH_DETECTED', severity: 'CRITICAL'
          }, { ...context, ...tx });
        }
        return { failure: new ApiError({
          code: replay ? 'TOKEN_THEFT_DETECTED' : 'INVALID_REFRESH_TOKEN', status: 401,
          messageAr: 'جلسة التحديث غير صالحة'
        }) };
      }

      const session = existingSession;

      const employee = await models.Employee.findById(session.employeeId).session(tx.session);
      const device = await models.EmployeeDevice.findById(session.deviceId).session(tx.session);

      if (!isSessionIdentityValid(employee, device, session)) {
        session.revokedAt = new Date();
        session.revokeReason = 'AUTH_STATE_CHANGED';
        await session.save({ session: tx.session });
        return {
          failure: new ApiError({
            code: 'SESSION_STALE',
            status: 401,
            messageAr: 'انتهت صلاحية الجلسة بسبب تغير الحساب أو الصلاحيات'
          })
        };
      }

      session.revokedAt = new Date();
      session.revokeReason = 'ROTATED';
      session.lastUsedAt = new Date();
      await session.save({ session: tx.session });

      const [role, resolved] = await Promise.all([
        models.Role.findById(employee.roleId).lean(),
        resolveEmployeePermissions(employee, { ...context, ...tx })
      ]);

      const auth = await issueSession(employee, device, { ...context, ...tx, sessionFamilyId: session.familyId ?? String(session._id) });
      return {
        accessToken: auth.accessToken,
        refreshToken: auth.refreshToken,
        expiresIn: auth.expiresIn,
        employee: toEmployeeDto(employee),
        role: role ? { id: String(role._id), name: role.name } : null,
        permissions: toSidebarPermissions(resolved.rows, resolved.pages),
        permissionKeys: resolved.permissionKeys
      };
    },
    context,
    context.transactionOptions
  );

  if (result.failure) throw result.failure;
  return result;
}

export async function logout({ refreshToken, allSessions = false }, context = {}) {
  if (typeof refreshToken !== 'string' || !refreshToken || typeof allSessions !== 'boolean') {
    throw new ApiError({ code: 'VALIDATION_ERROR', status: 422, messageAr: 'بيانات تسجيل الخروج غير صالحة' });
  }

  return runInTransaction(
    async (tx) => {
      const scope = { ...context, ...tx };
      const models = context.models ?? defaults;
      const current = await models.AuthSession.findOne({
        refreshTokenHash: hashToken(refreshToken)
      })
        .select('+refreshTokenHash')
        .session(tx.session);

      if (!current || current.expiresAt <= new Date() || (current.revokedAt && (current.revokeReason !== 'ROTATED' || !current.familyId))) return { revoked: true };
      // An old rotated token may terminate its own family, but cannot use
      // allSessions to revoke independent logins.
      const filter = allSessions && !current.revokedAt
        ? { employeeId: current.employeeId, revokedAt: null }
        : current.familyId
          ? { employeeId: current.employeeId, deviceId: current.deviceId, familyId: current.familyId, revokedAt: null }
          : { _id: current._id, revokedAt: null };

      await models.AuthSession.updateMany(
        filter,
        {
          $set: {
            revokedAt: context.now ?? new Date(),
            revokedBy: context.actorId ?? current.employeeId,
            revokeReason: allSessions ? 'LOGOUT_ALL' : 'LOGOUT'
          }
        },
        { session: tx.session }
      );

      clearAuthContextCache();

      await writeAudit(
        {
          eventType: allSessions ? 'AUTH_LOGOUT_ALL' : 'AUTH_LOGOUT',
          category: 'SECURITY',
          module: 'auth',
          action: 'logout',
          actor: { type: 'EMPLOYEE', id: current.employeeId },
          entity: { type: 'AuthSession', id: current._id },
          result: 'SUCCESS',
          severity: 'INFO',
          requestId: context.requestId
        },
        scope
      );

      return { revoked: true };
    },
    context,
    context.transactionOptions
  );
}
