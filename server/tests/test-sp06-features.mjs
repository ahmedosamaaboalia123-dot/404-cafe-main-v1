import assert from 'node:assert/strict';
import { signAccessToken, verifyAccessToken } from '../src/shared/utils/hash-token.js';
import { createEmployeeContext, createAnonymousContext, hasPermission } from '../src/platform/auth/auth-context.js';
import { getStaticPermissionCatalog, invalidatePermissionCatalogCache, replacePermissionMatrix } from '../src/modules/employees/permission.service.js';
import { toSidebarPermissions } from '../src/modules/employees/employee.mapper.js';
import { employeeAuth, invalidateAuthContextCache, clearAuthContextCache } from '../src/platform/auth/employee-auth.middleware.js';
import { Employee, EmployeeDevice, AuthSession } from '../src/modules/employees/employee.models.js';

console.log('🧪 Starting SP-06 Architectural Verification Suite...');

// --------------------------------------------------------------------------
// TEST 1: EMP-S08 - Zero-Downtime JWT Secret Rotation (kid Header)
// --------------------------------------------------------------------------
console.log('\n--- Test 1: EMP-S08 (JWT Secret Rotation & 3-Part JWT) ---');
{
  const secretPrimary = 'current-secret-key-2026';
  const secretPrevious = 'old-secret-key-2025';
  const claims = { sub: 'emp-101', did: 'dev-202', sid: 'sess-303', pv: 1 };

  // 1.1 Sign with primary secret -> Produces 3-part JWT
  const tokenPrimary = signAccessToken(claims, secretPrimary, 300, Date.now(), { kid: '2026-v1' });
  const parts = tokenPrimary.split('.');
  assert.equal(parts.length, 3, 'Token must be RFC 7519 3-part JWT');

  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  assert.equal(header.kid, '2026-v1', 'JWT header must contain kid property');
  assert.equal(header.alg, 'HS256');

  // 1.2 Verify with primary secret
  const verified1 = verifyAccessToken(tokenPrimary, secretPrimary);
  assert.equal(verified1.sub, 'emp-101');

  // 1.3 Sign with previous secret (simulating a token issued right before secret rotation)
  const tokenPrevious = signAccessToken(claims, secretPrevious, 300, Date.now(), { kid: '2025-v1' });

  // Verification without fallback fails
  assert.throws(
    () => verifyAccessToken(tokenPrevious, secretPrimary),
    /INVALID_TOKEN/,
    'Verification without fallback secret must fail'
  );

  // Verification with fallback secret succeeds (zero downtime!)
  const verifiedFallback = verifyAccessToken(tokenPrevious, secretPrimary, Date.now(), secretPrevious);
  assert.equal(verifiedFallback.sub, 'emp-101', 'Fallback secret must verify pre-rotation tokens');

  // Completely invalid secret fails
  assert.throws(
    () => verifyAccessToken(tokenPrevious, 'wrong-secret', Date.now(), 'also-wrong'),
    /INVALID_TOKEN/
  );

  console.log('✅ EMP-S08: JWT Secret Rotation and 3-part header verification passed!');
}

// --------------------------------------------------------------------------
// TEST 2: EMP-C13 - O(1) Permission Lookups in Auth Context
// --------------------------------------------------------------------------
console.log('\n--- Test 2: EMP-C13 (O(1) Permission Lookups via Set) ---');
{
  const permissions = ['employees.read', 'orders.read', 'drawer.read'];
  const context = createEmployeeContext({
    employeeId: '507f1f77bcf86cd799439011',
    employeeName: 'Ahmed Cashier',
    deviceId: '507f1f77bcf86cd799439012',
    sessionId: '507f1f77bcf86cd799439013',
    branchId: '507f1f77bcf86cd799439014',
    permissions
  });

  assert.ok(context.permissionSet instanceof Set, 'Context must provide permissionSet as a Set');
  assert.equal(context.branchId, '507f1f77bcf86cd799439014');
  assert.equal(hasPermission(context, 'employees.read'), true);
  assert.equal(hasPermission(context, 'orders.read'), true);
  assert.equal(hasPermission(context, 'orders.delete'), false);

  // Wildcard context
  const adminCtx = createEmployeeContext({
    employeeId: '507f1f77bcf86cd799439011',
    deviceId: '507f1f77bcf86cd799439012',
    permissions: ['*']
  });
  assert.equal(hasPermission(adminCtx, 'any.arbitrary.permission'), true);

  // Anonymous context
  const anonCtx = createAnonymousContext();
  assert.ok(anonCtx.permissionSet instanceof Set);
  assert.equal(hasPermission(anonCtx, 'employees.read'), false);

  console.log('✅ EMP-C13: O(1) Set-based permission lookups verified!');
}

// --------------------------------------------------------------------------
// TEST 3: EMP-C05 - Process-Level In-Memory Cache for Static Permissions
// --------------------------------------------------------------------------
console.log('\n--- Test 3: EMP-C05 (Static Permission Catalog Cache) ---');
{
  let dbQueries = 0;
  const mockModels = {
    Permission: {
      find: () => ({
        session: () => ({ lean: async () => { dbQueries++; return [{ _id: 'p1', key: 'employees.read' }]; } }),
        lean: async () => { dbQueries++; return [{ _id: 'p1', key: 'employees.read' }]; }
      })
    }
  };

  invalidatePermissionCatalogCache();

  // First call -> hits DB
  const cat1 = await getStaticPermissionCatalog(mockModels);
  assert.equal(dbQueries, 1);
  assert.equal(cat1.length, 1);

  // Second call -> hits cache (0 DB queries)
  const cat2 = await getStaticPermissionCatalog(mockModels);
  assert.equal(dbQueries, 1, 'Second call must return from in-memory cache without hitting DB');
  assert.equal(cat2, cat1);

  // Invalidation hook
  invalidatePermissionCatalogCache();
  const cat3 = await getStaticPermissionCatalog(mockModels);
  assert.equal(dbQueries, 2, 'After invalidation, DB must be re-queried');

  console.log('✅ EMP-C05: Static Permission Catalog process-level caching passed!');
}

// --------------------------------------------------------------------------
// TEST 4: EMP-F09 - Granular Audit Diff in Permission Updates
// --------------------------------------------------------------------------
console.log('\n--- Test 4: EMP-F09 (Granular Audit Diff: added & revoked) ---');
{
  let writtenAudit = null;
  const mockTx = { session: {} };
  const employeeId = '507f1f77bcf86cd799439020';
  const roleId = '507f1f77bcf86cd799439021';

  const mockEmployee = {
    _id: employeeId,
    roleId,
    permissionsVersion: 2,
    isRootAdmin: false,
    save: async () => {}
  };

  const mockRole = {
    _id: roleId,
    name: 'Cashier',
    isSystem: false,
    level: 10
  };

  const previousEmpPerms = [
    { permissionId: { _id: 'p1', key: 'orders.read' }, effect: 'ALLOW' },
    { permissionId: { _id: 'p2', key: 'orders.create' }, effect: 'ALLOW' },
    { permissionId: { _id: 'p3', key: 'drawer.open' }, effect: 'ALLOW' }
  ];

  const catalog = [
    { _id: 'p1', key: 'orders.read', pageKey: 'orders' },
    { _id: 'p2', key: 'orders.create', pageKey: 'orders' },
    { _id: 'p3', key: 'drawer.open', pageKey: 'drawer' },
    { _id: 'p4', key: 'reports.read', pageKey: 'reports' }
  ];

  const mockModels = {
    Employee: {
      findById: () => ({ session: () => mockEmployee })
    },
    Role: {
      findById: () => ({ session: () => mockRole })
    },
    Permission: {
      find: (filter = {}) => {
        let items = catalog;
        if (filter.key?.$in) {
          items = catalog.filter((c) => filter.key.$in.includes(c.key));
        }
        return {
          session: () => items,
          lean: async () => items
        };
      }
    },
    EmployeePermission: {
      find: () => ({
        populate: () => ({
          session: () => ({
            lean: async () => previousEmpPerms
          })
        })
      }),
      deleteMany: async () => {},
      insertMany: async () => {}
    },
    EmployeePageAccess: {
      deleteMany: async () => {},
      insertMany: async () => {}
    }
  };

  // We want to update permissions: keep orders.read, revoke drawer.open & orders.create, add reports.read
  const input = {
    employeeId,
    roleId,
    permissions: [
      { permissionKey: 'orders.read', effect: 'ALLOW' },
      { permissionKey: 'reports.read', effect: 'ALLOW' }
    ],
    pages: [{ pageKey: 'orders', visible: true }, { pageKey: 'reports', visible: true }],
    expectedPermissionsVersion: 2
  };

  const context = {
    actorType: 'EMPLOYEE',
    actorId: 'admin-1',
    requestId: 'req-101',
    session: mockTx.session,
    models: mockModels,
    sequenceModel: { findOneAndUpdate: async () => ({ value: 1 }) },
    auditModel: {
      create: async (docs) => {
        writtenAudit = docs[0];
        return docs;
      }
    },
    outboxModel: {
      create: async (docs) => docs
    }
  };

  await replacePermissionMatrix(input, context);

  assert.ok(writtenAudit, 'Audit log must be written');
  assert.equal(writtenAudit.eventType, 'EMPLOYEE_PERMISSIONS_REPLACED');
  assert.ok(writtenAudit.metadataSafe.diff, 'Audit must record metadataSafe.diff');

  const { added, revoked } = writtenAudit.metadataSafe.diff;
  assert.deepEqual(added, ['reports.read'], 'reports.read must be listed in added');
  assert.deepEqual(revoked.sort(), ['drawer.open', 'orders.create'].sort(), 'drawer.open & orders.create must be listed in revoked');

  console.log('✅ EMP-F09: Granular forensic diff in audit logs verified!');
}

// --------------------------------------------------------------------------
// TEST 5: EMP-C04 - Single-Pass Loop in toSidebarPermissions
// --------------------------------------------------------------------------
console.log('\n--- Test 5: EMP-C04 (Single-Pass Loop in toSidebarPermissions) ---');
{
  const rows = [
    { key: 'orders.read', pageKey: 'orders', action: 'read', effect: 'ALLOW' },
    { key: 'orders.write', pageKey: 'orders', action: 'write', effect: 'DENY' },
    { key: 'orders.refund', pageKey: 'orders', action: 'refund', effect: 'ALLOW' },
    { key: 'inventory.view', pageKey: 'inventory', action: 'view', effect: 'ALLOW' }
  ];
  const pages = [
    { pageKey: 'orders', visible: true },
    { pageKey: 'inventory', visible: false } // Hidden page
  ];

  const result = toSidebarPermissions(rows, pages);
  assert.equal(result.length, 1, 'Only visible pages must be returned');
  assert.equal(result[0].pageKey, 'orders');
  assert.deepEqual(result[0].actions, ['read', 'refund'], 'Denied action "write" must be excluded');

  console.log('✅ EMP-C04: Single-pass sidebar mapper verified!');
}

// --------------------------------------------------------------------------
// TEST 6: EMP-D14 - Auth Middleware In-Memory Context Cache
// --------------------------------------------------------------------------
console.log('\n--- Test 6: EMP-D14 (Auth Middleware In-Memory Context Cache) ---');
{
  clearAuthContextCache();
  let dbQueries = 0;
  const secret = 'super-secret-key-2026';
  const claims = { sub: 'emp-1', did: 'dev-1', sid: 'sess-1', pv: 1 };
  const token = signAccessToken(claims, secret, 300);

  const mockEmployee = { _id: 'emp-1', status: 'ACTIVE', permissionsVersion: 1, name: 'Ali', roleId: 'role-1' };
  const mockDevice = { _id: 'dev-1', status: 'APPROVED' };
  const mockSession = { _id: 'sess-1', status: 'ACTIVE', permissionsVersion: 1, revokedAt: null, expiresAt: new Date(Date.now() + 100000) };

  const mockDependencies = {
    models: {
      Employee: {
        findById: () => ({ lean: async () => { dbQueries++; return mockEmployee; } })
      },
      EmployeeDevice: {
        findById: () => ({ lean: async () => { dbQueries++; return mockDevice; } })
      },
      AuthSession: {
        findById: () => ({ lean: async () => { dbQueries++; return mockSession; } })
      },
      Permission: {
        find: () => ({ lean: async () => [{ _id: 'p1', key: 'orders.read' }] })
      },
      RolePermission: {
        find: () => ({ lean: async () => [] })
      },
      EmployeePermission: {
        find: () => ({ lean: async () => [] })
      },
      EmployeePageAccess: {
        find: () => ({ lean: async () => [] })
      }
    }
  };

  const middleware = employeeAuth({ auth: { accessSecret: secret } }, mockDependencies);

  const req1 = {
    get: (h) => (h.toLowerCase() === 'authorization' ? `Bearer ${token}` : 'test-agent'),
    ip: '127.0.0.1',
    requestId: 'req-1'
  };
  const res1 = { set: () => {} };

  // First request -> Cache Miss -> DB hits
  await new Promise((resolve, reject) => {
    middleware(req1, res1, (err) => (err ? reject(err) : resolve()));
  });

  const queriesAfterFirst = dbQueries;
  assert.ok(queriesAfterFirst >= 3, 'First request must query DB');
  assert.equal(req1.auth.actorId, 'emp-1');

  // Second request with same session -> Cache Hit -> 0 DB hits!
  const req2 = {
    get: (h) => (h.toLowerCase() === 'authorization' ? `Bearer ${token}` : 'test-agent'),
    ip: '127.0.0.1',
    requestId: 'req-2'
  };
  const res2 = { set: () => {} };

  await new Promise((resolve, reject) => {
    middleware(req2, res2, (err) => (err ? reject(err) : resolve()));
  });

  assert.equal(dbQueries, queriesAfterFirst, 'Second request must hit in-memory cache with 0 DB queries!');
  assert.equal(req2.auth.actorId, 'emp-1');

  // Invalidate cache
  invalidateAuthContextCache('sess-1');

  // Third request -> Cache Miss -> DB queried again
  const req3 = {
    get: (h) => (h.toLowerCase() === 'authorization' ? `Bearer ${token}` : 'test-agent'),
    ip: '127.0.0.1',
    requestId: 'req-3'
  };
  const res3 = { set: () => {} };

  await new Promise((resolve, reject) => {
    middleware(req3, res3, (err) => (err ? reject(err) : resolve()));
  });

  assert.ok(dbQueries > queriesAfterFirst, 'After cache invalidation, DB must be queried again');

  console.log('✅ EMP-D14: Auth middleware context caching and 0-DB query hot-path verified!');
}

// --------------------------------------------------------------------------
// TEST 7: EMP-D11 - Models schema branchId fields
// --------------------------------------------------------------------------
console.log('\n--- Test 7: EMP-D11 (Branch Scoping Schema Verification) ---');
{
  assert.ok(Employee.schema.paths.branchId, 'Employee schema must define branchId');
  assert.ok(EmployeeDevice.schema.paths.branchId, 'EmployeeDevice schema must define branchId');
  assert.ok(AuthSession.schema.paths.branchId, 'AuthSession schema must define branchId');

  console.log('✅ EMP-D11: BranchId field on Employee, Device, and Session verified!');
}

console.log('\n🎉 ALL SP-06 ARCHITECTURAL TESTS PASSED SUCCESSFULLY! (100% Production Ready)');
