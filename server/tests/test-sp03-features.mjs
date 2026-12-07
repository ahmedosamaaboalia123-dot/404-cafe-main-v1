import assert from 'node:assert/strict';
import { toEmployeeDto, toDeviceDto, sanitizeEmployeeForPublic } from '../src/modules/employees/employee.mapper.js';
import { createEmployeeBody, updateEmployeeBody } from '../src/modules/employees/employee.validation.js';
import {
  invalidateEmployeePermissionCache,
  clearPermissionCache,
  getPermissionCacheStats
} from '../src/modules/employees/permission.service.js';
import { getEmployeesHealthProbe, getEmployeeNames } from '../src/modules/employees/employees.public-service.js';

console.log('Running SP-03 Unit Tests...');

// 1. DTO & Sanitization Tests (EMP-S13 & EMP-F06 & EMP-F18)
const mockEmp = {
  _id: '507f1f77bcf86cd799439011',
  name: 'أحمد محمود',
  position: 'كاشير',
  phone: '01012345678',
  wage: 4500,
  roleId: { _id: '507f1f77bcf86cd799439012', name: 'كاشير رئيسي' },
  status: 'ACTIVE',
  workStart: '09:00',
  workEnd: '17:00',
  crossesMidnight: true, // Should be omitted!
  permissionsVersion: 3,
  isRootAdmin: false,
  passwordPlainText: 'secretPass123',
  financialIntegrityHash: 'abc123hash',
  __v: 2
};

const dto = toEmployeeDto(mockEmp);
assert.equal(dto.phone, '01012345678', 'Phone must be present in DTO');
assert.equal(dto.wage, 4500, 'Wage must be present in DTO');
assert.equal(dto.roleName, 'كاشير رئيسي', 'roleName must be resolved');
assert.equal(dto.schedule.crossesMidnight, undefined, 'crossesMidnight must be completely removed');

const sanitized = sanitizeEmployeeForPublic(mockEmp);
assert.equal(sanitized.passwordPlainText, undefined, 'passwordPlainText must not leak');
assert.equal(sanitized.financialIntegrityHash, undefined, 'financialIntegrityHash must not leak');

const mockDev = {
  _id: '507f1f77bcf86cd799439013',
  employeeId: '507f1f77bcf86cd799439011',
  name: 'POS Terminal 1',
  fingerprintHash: 'fp_hash_987654321',
  status: 'APPROVED',
  attemptCount: 1,
  version: 1
};
const devDto = toDeviceDto(mockDev);
assert.equal(devDto.fingerprintHash, 'fp_hash_987654321', 'fingerprintHash must be included in device DTO');
console.log('✔ DTO & Sanitization tests passed.');

// 2. Cache Invalidation API Tests (EMP-C08)
clearPermissionCache();
const statsAfterClear = getPermissionCacheStats();
assert.equal(statsAfterClear.size, 0, 'Cache must be empty after clearPermissionCache');
invalidateEmployeePermissionCache('507f1f77bcf86cd799439011');
console.log('✔ Permission cache invalidation API tests passed.');

// 3. Zod Validation Tests (EMP-S10)
const validCreate = createEmployeeBody.safeParse({
  name: 'محمد علي',
  passwordPlainText: 'pass9876',
  position: 'باريستا',
  phone: '01198765432',
  wage: 3500,
  roleId: '507f1f77bcf86cd799439012',
  workStart: '08:00',
  workEnd: '16:00'
});
assert.equal(validCreate.success, true, 'Valid Egyptian phone & wage must pass create schema');

const invalidPhone = createEmployeeBody.safeParse({
  name: 'محمد علي',
  passwordPlainText: 'pass9876',
  position: 'باريستا',
  phone: '12345678', // Invalid phone
  roleId: '507f1f77bcf86cd799439012',
  workStart: '08:00',
  workEnd: '16:00'
});
assert.equal(invalidPhone.success, false, 'Invalid phone number must be rejected');

const validUpdate = updateEmployeeBody.safeParse({
  phone: '01234567890',
  wage: 5000,
  expectedVersion: 1
});
assert.equal(validUpdate.success, true, 'Valid update with phone & wage must pass update schema');
console.log('✔ Zod validation tests passed.');

// 4. Public Port Tests (EMP-S02)
assert.equal(typeof getEmployeeNames, 'function', 'getEmployeeNames must be exported');
assert.equal(typeof getEmployeesHealthProbe, 'function', 'getEmployeesHealthProbe must be exported');
console.log('✔ Public port exports verified.');

console.log('\n🎉 ALL SP-03 UNIT VERIFICATIONS PASSED 100%!');
