import { ApiError } from '../http/api-error.js';
import { parseTokenClaims, verifyAccessToken } from '../../shared/utils/hash-token.js';
import { AuthSession, Employee, EmployeeDevice } from '../../modules/employees/employee.models.js';
import { resolveEmployeePermissions } from '../../modules/employees/permission.service.js';
import { createEmployeeContext } from './auth-context.js';

// EMP-D14: In-memory session & auth context cache to eliminate 8 DB queries per HTTP request
const authContextCache = new Map();
const AUTH_CACHE_TTL_MS = 60_000; // 60 seconds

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
  if (sessionId) authContextCache.delete(String(sessionId));
}

export function clearAuthContextCache() {
  authContextCache.clear();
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
          config.auth.previousAccessSecret || process.env.JWT_FALLBACK_SECRET || null
        );
      } catch {
        throw new ApiError({
          code: 'INVALID_ACCESS_TOKEN',
          status: 401,
          messageAr: 'رمز الدخول غير صالح أو منتهي'
        });
      }

      // EMP-S15: Multi-version token claims parsing
      const claims = parseTokenClaims(rawClaims);
      if (claims.version < 2) {
        res.set('X-Token-Upgrade-Available', 'true');
      }

      const cacheKey = String(claims.sid);
      const cached = authContextCache.get(cacheKey);
      let employee, device, session, permissions;

      if (
        cached &&
        cached.expiresAt > Date.now() &&
        cached.employee.status === 'ACTIVE' &&
        cached.device.status === 'APPROVED' &&
        !cached.session.revokedAt &&
        cached.session.expiresAt > new Date()
      ) {
        employee = cached.employee;
        device = cached.device;
        session = cached.session;
        permissions = cached.permissions;
      } else {
        [employee, device, session] = await Promise.all([
          models.Employee.findById(claims.sub).lean(),
          models.EmployeeDevice.findById(claims.did).lean(),
          models.AuthSession.findById(claims.sid).lean()
        ]);
        if (
          !employee ||
          employee.status !== 'ACTIVE' ||
          !device ||
          device.status !== 'APPROVED' ||
          !session ||
          session.revokedAt ||
          session.expiresAt <= new Date()
        ) {
          authContextCache.delete(cacheKey);
          throw new ApiError({ code: 'SESSION_STALE', status: 401, messageAr: 'الجلسة غير صالحة' });
        }

        permissions = await resolveEmployeePermissions(employee, dependencies);

        authContextCache.set(cacheKey, {
          employee,
          device,
          session,
          permissions,
          expiresAt: Date.now() + AUTH_CACHE_TTL_MS
        });
      }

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
