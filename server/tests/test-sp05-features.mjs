import assert from 'node:assert/strict';
import { AuthSession, Employee } from '../src/modules/employees/employee.models.js';
import { refreshSession, login } from '../src/modules/auth/auth.service.js';
import { getEmployeesScreen, invalidateRolesQueryCache } from '../src/modules/employees/employee.queries.js';
import { normalizeArabicName } from '../src/shared/utils/normalize-name.js';
import { hashToken } from '../src/shared/utils/hash-token.js';
import { ApiError } from '../src/platform/http/api-error.js';

console.log('🧪 Starting SP-05 Feature Unit Tests...');

// 1. Session TTL Index Verification (EMP-C16)
console.log('--- Testing Session TTL Index (EMP-C16) ---');
{
  const indexes = AuthSession.schema.indexes();
  const ttlRevokedIndex = indexes.find(([fields, opts]) => fields.revokedAt === 1 && opts?.expireAfterSeconds > 0);
  assert.ok(ttlRevokedIndex, 'AuthSession schema must contain a TTL index on revokedAt');
  const [fields, opts] = ttlRevokedIndex;
  assert.equal(opts.expireAfterSeconds, 7 * 86400, 'TTL for revoked sessions must be 7 days (604800s)');
  assert.deepEqual(opts.partialFilterExpression, { revokedAt: { $type: 'date' } });
  console.log('✅ Session TTL index on revokedAt verified');
}

// 2. Token Reuse & Theft Detection (RFC 6819 - EMP-D16)
console.log('--- Testing RFC 6819 Token Theft Detection (EMP-D16) ---');
{
  const stolenToken = 'stolen_refresh_token_test_123';
  const stolenHash = hashToken(stolenToken);

  let updatedRevokedSessions = [];
  let securityAudits = [];

  const mockSession = {
    _id: '507f1f77bcf86cd799439001',
    employeeId: '507f1f77bcf86cd799439002',
    deviceId: '507f1f77bcf86cd799439003',
    refreshTokenHash: stolenHash,
    revokedAt: new Date(Date.now() - 3600000), // Revoked 1 hour ago!
    expiresAt: new Date(Date.now() + 86400000)
  };

  const mockModels = {
    AuthSession: {
      findOne: () => ({
        select: () => ({
          session: () => mockSession
        })
      }),
      updateMany: async (filter, update) => {
        updatedRevokedSessions.push({ filter, update });
        return { modifiedCount: 3 };
      }
    },
    Employee: {
      findById: () => ({
        session: () => ({ _id: mockSession.employeeId, status: 'ACTIVE' })
      })
    },
    EmployeeDevice: {
      findById: () => ({
        session: () => ({ _id: mockSession.deviceId, status: 'APPROVED' })
      })
    }
  };

  const mockContext = {
    session: {},
    models: mockModels,
    actorId: 'test-actor',
    auditModel: {
      create: async (records) => {
        securityAudits.push(...records);
        return records;
      }
    },
    sequenceModel: { findOneAndUpdate: async () => ({ value: 1 }) },
    outboxModel: { create: async () => [{}] }
  };

  let caughtTheftError = null;
  try {
    await refreshSession(stolenToken, mockContext);
  } catch (err) {
    caughtTheftError = err;
  }

  assert.ok(caughtTheftError, 'Reusing revoked token must throw an error');
  assert.equal(caughtTheftError.code, 'TOKEN_THEFT_DETECTED');
  assert.equal(caughtTheftError.status, 401);
  assert.ok(updatedRevokedSessions.length > 0, 'Must revoke all active sessions of the employee');
  assert.equal(updatedRevokedSessions[0].update.$set.revokeReason, 'TOKEN_REUSE_DETECTED');
  assert.ok(securityAudits.some((a) => a.eventType === 'SECURITY_TOKEN_THEFT_DETECTED'), 'Must log SECURITY_TOKEN_THEFT_DETECTED audit');
  console.log('✅ RFC 6819 Token Theft Detection passed all tests');
}

// 3. Outbox Event on Pending Device Login (EMP-S06)
console.log('--- Testing Outbox Pending Device Event (EMP-S06) ---');
{
  const outboxEvents = [];
  const mockModels = {
    Employee: {
      findOne: () => ({
        select: () => ({
          session: () => ({
            _id: '507f1f77bcf86cd799439002',
            name: 'احمد محمود',
            normalizedName: 'احمد محمود',
            passwordPlainText: '123456',
            status: 'ACTIVE',
            roleId: '507f1f77bcf86cd799439005',
            failedLoginAttempts: 0,
            save: async () => {}
          })
        })
      }),
      findByIdAndUpdate: async () => ({})
    },
    Role: {
      findById: () => ({
        session: () => ({ _id: '507f1f77bcf86cd799439005', name: 'Cashier', level: 10, isSystem: false })
      })
    },
    EmployeeDevice: {
      findOne: () => ({
        session: () => null // New unregistered device
      }),
      countDocuments: () => ({
        session: () => 1
      }),
      findOneAndUpdate: async (filter, update) => ({
        _id: '507f1f77bcf86cd799439099',
        status: 'PENDING',
        name: 'Cashier POS 1',
        browser: 'Chrome',
        os: 'Windows'
      }),
      create: async (arr) => [{ ...arr[0], _id: '507f1f77bcf86cd799439099' }]
    },
    LoginAttempt: {
      create: async () => {}
    }
  };

  const mockContext = {
    session: {},
    models: mockModels,
    outboxModel: {
      create: async (records) => {
        outboxEvents.push(...records);
        return records;
      }
    },
    auditModel: { create: async () => [{}] },
    sequenceModel: { findOneAndUpdate: async () => ({ value: 1 }) }
  };

  const loginResult = await login(
    {
      name: 'أحمد محمود',
      password: '123456',
      fingerprint: 'browser_fp_abc_123',
      device: { name: 'Cashier POS 1', browser: 'Chrome', os: 'Windows' }
    },
    mockContext
  );

  assert.equal(loginResult.status, 'DEVICE_APPROVAL_REQUIRED');
  assert.equal(loginResult.httpStatus, 202);
  assert.ok(outboxEvents.length > 0, 'Must create an outbox event for pending device');
  const devEvent = outboxEvents.find((e) => e.eventType === 'employee-device.pending-approval');
  assert.ok(devEvent, 'Outbox eventType must be employee-device.pending-approval');
  console.log('✅ Outbox pending device event verified');
}

// 4. Indexed Arabic Search & Streamlined Queries (EMP-C06 & EMP-D18)
console.log('--- Testing Arabic Search & Queries (EMP-C06 & EMP-D18) ---');
{
  let executedQueries = [];

  const mockModels = {
    Employee: {
      find: (q) => {
        executedQueries.push({ method: 'find', query: q });
        return {
          sort: () => ({
            skip: () => ({
              limit: () => ({
                lean: async () => [
                  { _id: '1', name: 'أحمد محمد', normalizedName: 'احمد محمد', roleId: 'r1' }
                ]
              })
            })
          })
        };
      },
      countDocuments: async (q) => {
        executedQueries.push({ method: 'countDocuments', query: q });
        return 1;
      }
    },
    Role: {
      find: () => {
        executedQueries.push({ method: 'Role.find' });
        return {
          sort: () => ({
            lean: async () => [{ _id: 'r1', name: 'كاشير', level: 10 }]
          })
        };
      }
    },
    EmployeeDevice: {
      countDocuments: async (q) => {
        executedQueries.push({ method: 'EmployeeDevice.countDocuments', query: q });
        return 0;
      }
    }
  };

  // Searching for "أحمد" with Hamza must query normalizedName with normalized Arabic
  invalidateRolesQueryCache();
  const screen = await getEmployeesScreen(
    { search: 'أحمد', page: 1, limit: 10 },
    { models: mockModels }
  );

  assert.ok(screen.employees.length > 0);
  const findCall = executedQueries.find((q) => q.method === 'find');
  const normSearch = findCall.query.normalizedName || findCall.query.$or?.find((c) => c.normalizedName)?.normalizedName;
  assert.ok(normSearch, 'Must search by normalizedName');
  assert.ok(normSearch.$regex.includes('احمد'), 'Must match normalized search');

  // Verify caching: calling again should not re-query Role.find from DB
  const roleFindCountBefore = executedQueries.filter((q) => q.method === 'Role.find').length;
  await getEmployeesScreen({ page: 2, limit: 10 }, { models: mockModels });
  const roleFindCountAfter = executedQueries.filter((q) => q.method === 'Role.find').length;
  assert.equal(roleFindCountBefore, roleFindCountAfter, 'Role catalog must be served from cache');
  console.log('✅ Indexed Arabic search and roles cache verified');
}

console.log('🎉 ALL SP-05 FEATURE TESTS PASSED (100%)!');
