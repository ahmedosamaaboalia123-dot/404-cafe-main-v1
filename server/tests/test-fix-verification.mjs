import assert from 'node:assert/strict';
import { parsePage } from '../src/platform/database/pagination.js';
import { hasOpenShiftForEmployee } from '../src/modules/drawer/drawer.public-service.js';
import { deleteEmployee } from '../src/modules/employees/employee.service.js';

console.log('🧪 Starting Verification of Reported User Bugs & Fixes...');

// Test 1: parsePage limits
console.log('Testing parsePage limits (10, 25, 50, 100)...');
for (const limit of [10, 25, 50, 100]) {
  const parsed = parsePage({ page: '1', limit: String(limit) });
  assert.equal(parsed.page, 1);
  assert.equal(parsed.limit, limit);
}
console.log('  ✔ parsePage allows 10, 25, 50, 100 correctly!');

// Test 2: hasOpenShiftForEmployee only matches the given employee
console.log('Testing hasOpenShiftForEmployee scope isolation...');
let queriedFilter = null;
const mockDrawerModels = {
  CashDrawerShift: {
    exists: async (filter) => {
      queriedFilter = filter;
      return false;
    }
  }
};
await hasOpenShiftForEmployee('emp-456', { drawerModels: mockDrawerModels });
assert.deepEqual(queriedFilter, {
  $or: [{ scopeId: 'emp-456' }, { openedBy: 'emp-456' }],
  status: { $in: ['OPEN', 'CLOSING'] }
});
console.log('  ✔ hasOpenShiftForEmployee checks scopeId / openedBy strictly for target employee!');

// Test 3: deleteEmployee archival when document exists
console.log('Testing deleteEmployee archival without false OCC blocking...');
const mockEmployeeDoc = {
  _id: 'emp-123',
  name: 'أحمد كاشير',
  normalizedName: 'احمد كاشير',
  position: 'كاشير',
  status: 'ACTIVE',
  isDeleted: false,
  __v: 3,
  save: async () => mockEmployeeDoc
};

let updatedDoc = null;
const mockEmployeeModels = {
  Employee: {
    findOne: () => ({ session: async () => null }), // Simulate expectedVersion mismatch in findOne
    findById: () => ({ session: async () => mockEmployeeDoc }), // Found in DB by id
    updateOne: async (query, update) => {
      updatedDoc = { query, update };
      return { modifiedCount: 1 };
    }
  },
  Role: {
    findById: () => ({ session: async () => ({ name: 'Employee', level: 10, isSystem: true }) })
  },
  AuthSession: {
    find: () => ({ session: () => ({ lean: async () => [] }) }),
    updateMany: async () => ({ modifiedCount: 1 })
  },
  OutboxEvent: {
    findOne: () => ({ sort: () => ({ select: () => ({ session: async () => ({ sequence: 10 }) }) }) })
  }
};

const deleteResult = await deleteEmployee('emp-123', { expectedVersion: 0 }, {
  session: {
    startTransaction: () => {},
    commitTransaction: async () => {},
    abortTransaction: async () => {},
    endSession: async () => {}
  },
  models: mockEmployeeModels,
  actorId: 'admin-999',
  drawerModels: mockDrawerModels,
  auditModel: { create: async ([v]) => [v] },
  outboxModel: { create: async ([v]) => [v] },
  sequenceModel: { findOneAndUpdate: async () => ({ value: 1 }) }
});

assert.equal(deleteResult.deleted, true);
assert.equal(deleteResult.employeeId, 'emp-123');
assert.equal(updatedDoc.query._id, 'emp-123');
assert.equal(updatedDoc.update.$set.isDeleted, true);
console.log('  ✔ deleteEmployee successfully archives employee without OCC version block!');

// Test 4: Root admin immunity correctly protects real Admin accounts (name 'Admin' or level 100)
console.log('Testing true Root Admin protection...');
const mockAdminModels = {
  ...mockEmployeeModels,
  Role: {
    findById: () => ({ session: async () => ({ name: 'Admin', level: 100, isSystem: true }) })
  }
};
let adminBlocked = false;
try {
  await deleteEmployee('emp-123', { expectedVersion: 0 }, {
    session: { startTransaction: () => {}, commitTransaction: async () => {}, abortTransaction: async () => {}, endSession: async () => {} },
    models: mockAdminModels,
    actorId: 'admin-999',
    drawerModels: mockDrawerModels,
  });
} catch (e) {
  if (e.code === 'ROOT_ADMIN_IMMUNITY') adminBlocked = true;
}
assert.equal(adminBlocked, true, 'True Admin account must be protected by ROOT_ADMIN_IMMUNITY');
console.log('  ✔ True Admin account is properly protected by ROOT_ADMIN_IMMUNITY!');

console.log('✅ ALL BUG FIX TESTS PASSED 100%!');
