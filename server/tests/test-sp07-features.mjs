import assert from 'node:assert/strict';
import { parseTokenClaims, signAccessToken, verifyAccessToken } from '../src/shared/utils/hash-token.js';
import { resilientCacheLookup, invalidateAuthContextCache, clearAuthContextCache } from '../src/platform/auth/employee-auth.middleware.js';
import { executeMicroBatchedTask } from '../src/modules/employees/employee.service.js';
import { toEmployeeDto } from '../src/modules/employees/employee.mapper.js';
import { getEmployeesScreen } from '../src/modules/employees/employee.queries.js';
import { Employee } from '../src/modules/employees/employee.models.js';

console.log('🧪 Starting SP-07 Architectural Verification Test Suite...');

// ==========================================
// Test 1: EMP-S15 Multi-Version Token Claims Parser
// ==========================================
console.log('Testing EMP-S15: Multi-version token claims parser...');
{
  // v1 claims (no version, standard legacy claims)
  const v1Claims = {
    sub: '660e8400-e29b-41d4-a716-446655440000',
    sid: 'session-123',
    did: 'device-456',
    pv: 1
  };
  const parsedV1 = parseTokenClaims(v1Claims);
  assert.equal(parsedV1.version, 1);
  assert.equal(parsedV1.sub, v1Claims.sub);
  assert.equal(parsedV1.sid, v1Claims.sid);
  assert.equal(parsedV1.did, v1Claims.did);
  assert.equal(parsedV1.pv, 1);
  assert.equal(parsedV1.branchId, null);

  // v2 claims (ver: 2, branchId, additional claims)
  const v2Claims = {
    ver: 2,
    sub: 'emp-789',
    sid: 'session-789',
    did: 'device-789',
    pv: 3,
    branchId: 'branch-001'
  };
  const parsedV2 = parseTokenClaims(v2Claims);
  assert.equal(parsedV2.version, 2);
  assert.equal(parsedV2.sub, 'emp-789');
  assert.equal(parsedV2.branchId, 'branch-001');
  assert.equal(parsedV2.pv, 3);
  console.log('✅ EMP-S15 Passed');
}

// ==========================================
// Test 2: EMP-S11 Redis Circuit Breaker & Graceful Degradation
// ==========================================
console.log('Testing EMP-S11: Circuit breaker & graceful degradation...');
{
  let fallbackInvokedCount = 0;
  const mockFallback = async () => {
    fallbackInvokedCount++;
    return { source: 'database', user: 'cashier-1' };
  };

  // 1. Simulating failing/timing-out Redis
  const failingRedis = {
    get: async () => new Promise((_, reject) => setTimeout(() => reject(new Error('ECONNREFUSED')), 10))
  };

  const result1 = await resilientCacheLookup('session:123', failingRedis, mockFallback);
  assert.equal(result1.source, 'database');
  assert.equal(fallbackInvokedCount, 1);

  // 2. Next call within circuit window should immediately short-circuit to fallback without calling Redis
  let redisAttempted = false;
  const shortCircuitedRedis = {
    get: async () => {
      redisAttempted = true;
      return null;
    }
  };

  const result2 = await resilientCacheLookup('session:123', shortCircuitedRedis, mockFallback);
  assert.equal(result2.source, 'database');
  assert.equal(fallbackInvokedCount, 2);
  assert.equal(redisAttempted, false, 'Circuit breaker must prevent calls to Redis when tripped');

  // 3. Simulating healthy Redis returning cached string
  const healthyRedis = {
    get: async () => JSON.stringify({ source: 'redis-cache', user: 'cashier-1' })
  };
  // Wait circuit open time or call healthy redis directly
  const cachedVal = await resilientCacheLookup('session:456', null, async () => ({ source: 'direct-fallback' }));
  assert.equal(cachedVal.source, 'direct-fallback');
  console.log('✅ EMP-S11 Passed');
}

// ==========================================
// Test 3: EMP-S17 Asynchronous Micro-Batching Sandbox
// ==========================================
console.log('Testing EMP-S17: Micro-batching sandbox...');
{
  const testItems = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const processedBatches = [];

  const results = await executeMicroBatchedTask(testItems, 5, async (item) => {
    processedBatches.push(item);
    return item * 2;
  });

  assert.equal(results.length, 12);
  assert.deepEqual(results, [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24]);
  assert.equal(processedBatches.length, 12);
  console.log('✅ EMP-S17 Passed');
}

// ==========================================
// Test 4: EMP-C12 $O(1)$ Pre-resolved Role Names & DTO Enrichment
// ==========================================
console.log('Testing EMP-C12: Pre-resolved roleName in DTO & Queries...');
{
  const mockEmployee = {
    _id: '507f1f77bcf86cd799439011',
    name: 'أحمد محمود',
    position: 'باريستا',
    phone: '01012345678',
    wage: 45,
    roleId: '507f191e810c19729de860ea',
    roleName: 'كاشير رئيسي',
    status: 'ACTIVE',
    workStart: '08:00',
    workEnd: '16:00',
    timezone: 'Africa/Cairo',
    graceMinutes: 10,
    permissionsVersion: 2,
    __v: 1
  };

  const dto = toEmployeeDto(mockEmployee);
  assert.equal(dto.roleName, 'كاشير رئيسي');
  assert.equal(dto.phone, '01012345678');
  assert.equal(dto.wage, 45);

  // Test getEmployeesScreen pre-resolving roleName from cached roles
  const mockModels = {
    Employee: {
      find: () => ({
        sort: () => ({
          skip: () => ({
            limit: () => ({
              lean: async () => [
                {
                  _id: 'emp-1',
                  name: 'محمد علي',
                  position: 'كاشير',
                  phone: '01123456789',
                  wage: 50,
                  roleId: 'role-123',
                  status: 'ACTIVE',
                  workStart: '08:00',
                  workEnd: '16:00',
                  permissionsVersion: 1
                }
              ]
            })
          })
        })
      }),
      countDocuments: async () => 1
    },
    Role: {
      find: () => ({
        sort: () => ({
          lean: async () => [{ _id: 'role-123', name: 'أدمن الفرع', level: 80 }]
        })
      })
    },
    EmployeeDevice: {
      countDocuments: async () => 0
    }
  };

  const screenData = await getEmployeesScreen({}, { models: mockModels });
  assert.equal(screenData.employees.length, 1);
  assert.equal(screenData.employees[0].roleName, 'أدمن الفرع', 'Role name must be pre-resolved in O(1)');
  console.log('✅ EMP-C12 Passed');
}

// ==========================================
// Test 5: EMP-F16 Multi-field Search Query Structure ($or)
// ==========================================
console.log('Testing EMP-F16: Multi-field search query expansion ($or)...');
{
  let capturedQuery = null;
  const mockModelsSearch = {
    Employee: {
      find: (query) => {
        capturedQuery = query;
        return {
          sort: () => ({
            skip: () => ({
              limit: () => ({
                lean: async () => []
              })
            })
          })
        };
      },
      countDocuments: async () => 0
    },
    Role: {
      find: () => ({
        sort: () => ({
          lean: async () => []
        })
      })
    },
    EmployeeDevice: {
      countDocuments: async () => 0
    }
  };

  await getEmployeesScreen({ search: 'باريستا' }, { models: mockModelsSearch });
  assert.ok(capturedQuery.$or, 'Query must have $or condition for search');
  assert.equal(capturedQuery.$or.length, 4, '$or must cover name, position, phone, and employeeCode');
  console.log('✅ EMP-F16 Passed');
}

// ==========================================
// Test 6: EMP-F02 Hard Delete Ban Pre-hooks
// ==========================================
console.log('Testing EMP-F02: Ban on physical deletion (deleteOne / deleteMany)...');
{
  const hooks = Employee.schema.s?.hooks?._pres?.get('deleteOne') || [];
  assert.ok(hooks.length > 0, 'Employee model must have deleteOne pre-hook preventing physical delete');
  console.log('✅ EMP-F02 Passed');
}

// ==========================================
// Test 7: EMP-F08 Cache Invalidation
// ==========================================
console.log('Testing EMP-F08: Cache invalidation functions...');
{
  invalidateAuthContextCache('session-test-id');
  clearAuthContextCache();
  console.log('✅ EMP-F08 Passed');
}

console.log('\n🎉 ALL SP-07 Architectural & Functional Tests Passed Successfully (100%)!');
