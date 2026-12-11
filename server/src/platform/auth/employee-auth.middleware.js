import { ApiError } from '../http/api-error.js';
import { accessTokenKeyOptions, parseTokenClaims, verifyAccessToken } from '../../shared/utils/hash-token.js';
import { AuthSession, Employee, EmployeeDevice } from '../../modules/employees/employee.models.js';
import { resolveEmployeePermissions } from '../../modules/employees/permission.service.js';
import { createEmployeeContext } from './auth-context.js';

// Authentication state must be re-read from MongoDB on every admission.
 // Compatibility exports remain for existing callers; no session cache grants access.

// EMP-S11: Circuit breaker & graceful degradation for distributed cache (Redis)
let redisCircuitOpen = false;
let redisCircuitOpenUntil = 0;

export async function resilientCacheLookup(key, redisClient, fallbackFetch) {
  const now = Date.now();
  if (redisCircuitOpen && now < redisCircuitOpenUntil) {
    return fallbackFetch();
  }
  if (!redisClient || typeof redisClient.get !== 'function') {
    return fallbackFetch();
  }
  try {
    const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('CACHE_TIMEOUT')), 50));
    const cached = await Promise.race([redisClient.get(key), timeoutPromise]);
    if (redisCircuitOpen) redisCircuitOpen = false;
    return cached ? JSON.parse(cached) : fallbackFetch();
  } catch {
    redisCircuitOpen = true;
    redisCircuitOpenUntil = Date.now() + 30_000; // Open circuit breaker for 30 seconds
    return fallbackFetch();
  }
}

export function invalidateAuthContextCache(sessionId) {
  void sessionId;
}

export function clearAuthContextCache() {
  // No cached authentication state.
}

export function isSessionIdentityValid(employee, device, session, claims = null, now = Date.now()) {
  const same = (a, b) => a != null && b != null && String(a) === String(b);
  return Boolean(employee && employee.status === 'ACTIVE' && !employee.isDeleted &&
    device && device.status === 'APPROVED' && session && !session.revokedAt &&
    Number.isFinite(new Date(session.expiresAt).getTime()) && new Date(session.expiresAt).getTime() > now &&
    same(device.employeeId, employee._id) && same(session.employeeId, employee._id) &&
    same(session.deviceId, device._id) &&
    (!claims || (same(claims.sub, employee._id) && same(claims.did, device._id) && same(claims.sid, session._id))));
}

export function employeeAuth(config, dependencies = {}) {
  const models = dependencies.models ?? { AuthSession, Employee, EmployeeDevice };
  return async function authenticateEmployee(req, res, next) {
    try {
      const header = req.get('authorization');
      if (!header?.startsWith('Bearer '))
        throw new ApiError({ code: 'AUTH_REQUIRED', status: 401, messageAr: 'تسجيل الدخول مطلوب' });
      let rawClaims;
      try {
        // EMP-S08: Dual-key verification supporting zero-downtime key rotation
        rawClaims = verifyAccessToken(
          header.slice(7),
          config.auth.accessSecret,
          Date.now(),
          accessTokenKeyOptions(config.auth)
        );
      } catch {
        throw new ApiError({
          code: 'INVALID_ACCESS_TOKEN',
          status: 401,
          messageAr: 'رمز الدخول غير صالح أو منتهي'
        });
      }

      const claims = parseTokenClaims(rawClaims);
      // Object IDs are checked before querying production Mongoose models.
      if (!dependencies.models && ![claims.sub, claims.did, claims.sid].every(id => /^[a-f0-9]{24}$/i.test(id))) {
        throw new ApiError({ code: 'INVALID_ACCESS_TOKEN', status: 401, messageAr: 'رمز الدخول غير صالح' });
      }
      const [employee, device, session] = await Promise.all([
        models.Employee.findById(claims.sub).lean(),
        models.EmployeeDevice.findById(claims.did).lean(),
        models.AuthSession.findById(claims.sid).lean()
      ]);
      if (!isSessionIdentityValid(employee, device, session, claims)) {
        throw new ApiError({ code: 'SESSION_STALE', status: 401, messageAr: 'الجلسة غير صالحة' });
      }
      const permissions = await resolveEmployeePermissions(employee, dependencies);

      // EMP-D08: In-flight permissions refresh without kicking active cashiers off
      if (claims.pv !== employee.permissionsVersion || session.permissionsVersion !== employee.permissionsVersion) {
        res.set('X-Permissions-Updated', 'true');
      }

      req.authRuntime = { employee, permissions };
      req.auth = createEmployeeContext({
        employeeId: employee._id,
        employeeName: employee.name,
        deviceId: device._id,
        sessionId: session._id,
        branchId: employee.branchId || null,
        roleIds: [employee.roleId],
        permissions: permissions.permissionKeys,
        requestId: req.requestId,
        ip: req.ip,
        userAgent: req.get('user-agent')
      });
      next();
    } catch (error) {
      next(error);
    }
  };
}
