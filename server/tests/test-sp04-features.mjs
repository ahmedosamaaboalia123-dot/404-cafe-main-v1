import assert from 'node:assert/strict';
import { PhoneNumberVO } from '../src/shared/domain/phone-number.vo.js';
import { WorkScheduleVO } from '../src/shared/domain/work-schedule.vo.js';
import { phoneSchema } from '../src/modules/employees/employee.validation.js';
import { decideDevice } from '../src/modules/employees/employee.service.js';
import { ApiError } from '../src/platform/http/api-error.js';

console.log('🧪 Starting SP-04 Feature Unit Tests...');

// 1. PhoneNumberVO Tests
console.log('--- Testing PhoneNumberVO ---');
{
  // Valid 11-digit Egyptian numbers
  const vo1 = new PhoneNumberVO('01012345678');
  assert.equal(vo1.value, '01012345678');
  assert.equal(vo1.toString(), '01012345678');
  assert.equal(JSON.stringify(vo1), '"01012345678"');

  const vo2 = new PhoneNumberVO('01198765432');
  assert.equal(vo2.value, '01198765432');

  const vo3 = new PhoneNumberVO('01200000000');
  assert.equal(vo3.value, '01200000000');

  const vo4 = new PhoneNumberVO('01555555555');
  assert.equal(vo4.value, '01555555555');

  // Country code +20 stripping
  const vo5 = new PhoneNumberVO('+201012345678');
  assert.equal(vo5.value, '01012345678');

  const vo6 = new PhoneNumberVO('201198765432');
  assert.equal(vo6.value, '01198765432');

  // Spaces and formatting characters
  const vo7 = new PhoneNumberVO('010-1234-5678');
  assert.equal(vo7.value, '01012345678');

  // Empty or null
  const voNull = new PhoneNumberVO(null);
  assert.equal(voNull.value, null);

  const voEmpty = new PhoneNumberVO('');
  assert.equal(voEmpty.value, null);

  // Invalid numbers should throw Error
  assert.throws(() => new PhoneNumberVO('01312345678'), /مصر.*صالح/);
  assert.throws(() => new PhoneNumberVO('0101234567'), /مصر.*صالح/); // 10 digits
  assert.throws(() => new PhoneNumberVO('010123456789'), /مصر.*صالح/); // 12 digits
  assert.throws(() => new PhoneNumberVO('abcdefghijk'), /مصر.*صالح/);
  console.log('✅ PhoneNumberVO passed all tests');
}

// 2. WorkScheduleVO Tests
console.log('--- Testing WorkScheduleVO ---');
{
  const sched1 = new WorkScheduleVO({
    workStart: '08:00',
    workEnd: '16:00',
    graceMinutes: 15
  });
  assert.equal(sched1.workStart, '08:00');
  assert.equal(sched1.workEnd, '16:00');
  assert.equal(sched1.timezone, 'Africa/Cairo');
  assert.equal(sched1.graceMinutes, 15);
  assert.equal(sched1.durationMinutes(), 8 * 60);

  // Overnight schedule
  const schedNight = new WorkScheduleVO({
    workStart: '20:00',
    workEnd: '04:00'
  });
  assert.equal(schedNight.durationMinutes(), 8 * 60);

  // Grace minutes clamping
  const schedClamp = new WorkScheduleVO({
    workStart: '09:00',
    workEnd: '17:00',
    graceMinutes: 300 // Exceeds 180 max
  });
  assert.equal(schedClamp.graceMinutes, 180);

  const schedNegative = new WorkScheduleVO({
    workStart: '09:00',
    workEnd: '17:00',
    graceMinutes: -20
  });
  assert.equal(schedNegative.graceMinutes, 0);

  // Invalid times
  assert.throws(() => new WorkScheduleVO({ workStart: '25:00', workEnd: '12:00' }), /HH:MM/);
  assert.throws(() => new WorkScheduleVO({ workStart: '09:00', workEnd: '12:65' }), /HH:MM/);
  assert.throws(() => new WorkScheduleVO({ workStart: '9:00', workEnd: '12:00' }), /HH:MM/);
  console.log('✅ WorkScheduleVO passed all tests');
}

// 3. Zod phoneSchema Tests
console.log('--- Testing phoneSchema with PhoneNumberVO ---');
{
  const parsed1 = phoneSchema.safeParse('01012345678');
  assert.equal(parsed1.success, true);
  assert.equal(parsed1.data, '01012345678');

  const parsedFormatted = phoneSchema.safeParse('+20 11 2345 6789');
  assert.equal(parsedFormatted.success, true);
  assert.equal(parsedFormatted.data, '01123456789');

  const parsedInvalid = phoneSchema.safeParse('01912345678');
  assert.equal(parsedInvalid.success, false);
  console.log('✅ phoneSchema passed all tests');
}

// 4. decideDevice Drawer Lock & Root Admin Immunity Tests (Mocked DB)
console.log('--- Testing decideDevice Business Rules ---');
{
  const mockDevice = {
    _id: '507f1f77bcf86cd799439011',
    employeeId: '507f1f77bcf86cd799439012',
    status: 'APPROVED',
    __v: 1,
    set(fields) {
      Object.assign(this, fields);
    },
    async save() {
      return this;
    }
  };

  const mockEmployee = {
    _id: '507f1f77bcf86cd799439012',
    isRootAdmin: false,
    roleId: '507f1f77bcf86cd799439013'
  };

  const mockRole = {
    _id: '507f1f77bcf86cd799439013',
    level: 20,
    isSystem: false
  };

  const mockModels = {
    EmployeeDevice: {
      findOne: () => ({
        session: () => mockDevice
      }),
      countDocuments: () => ({
        session: () => 1
      })
    },
    Employee: {
      findById: () => ({
        session: () => mockEmployee
      })
    },
    Role: {
      findById: () => ({
        session: () => mockRole
      })
    },
    AuthSession: {
      updateMany: async () => ({ modifiedCount: 1 })
    },
    OutboxEvent: {
      create: async () => {}
    }
  };

  const baseMockContext = {
    session: {},
    models: mockModels,
    actorId: '507f1f77bcf86cd799439099',
    auditModel: { create: async () => [{}] },
    sequenceModel: { findOneAndUpdate: async () => ({ value: 1 }) },
    outboxModel: { create: async () => [{}] },
    drawerModels: {
      CashDrawerShift: {
        exists: async () => false
      }
    }
  };

  // Test Drawer Active Lock (EMP-D07)
  let drawerLockTested = false;
  try {
    await decideDevice(
      mockDevice._id,
      'BLOCKED',
      { reason: 'اختبار حظر جهاز بكاشير نشط', expectedVersion: 1 },
      {
        ...baseMockContext,
        drawerModels: {
          CashDrawerShift: {
            exists: async () => true
          }
        }
      }
    );
  } catch (err) {
    if (err.code === 'DRAWER_ACTIVE_LOCK' && err.status === 409) {
      drawerLockTested = true;
    }
  }
  assert.equal(drawerLockTested, true, 'Cashier with active drawer shift must throw 409 DRAWER_ACTIVE_LOCK when blocking device');

  // Test Root Admin Immunity (EMP-F15)
  mockEmployee.isRootAdmin = true;
  let rootAdminImmunityTested = false;
  try {
    await decideDevice(
      mockDevice._id,
      'BLOCKED',
      { reason: 'محاولة حظر جهاز أدمن', expectedVersion: 1 },
      baseMockContext
    );
  } catch (err) {
    if (err.code === 'ROOT_ADMIN_IMMUNITY' && err.status === 403) {
      rootAdminImmunityTested = true;
    }
  }
  assert.equal(rootAdminImmunityTested, true, 'Root admin device immunity must throw 403 ROOT_ADMIN_IMMUNITY');

  // Test Mongoose Null Unsetting (EMP-C17)
  mockEmployee.isRootAdmin = false;
  mockDevice.status = 'BLOCKED';
  mockDevice.blockedAt = new Date();
  mockDevice.blockedBy = '507f1f77bcf86cd799439099';
  mockDevice.decisionReason = 'حظر قديم';

  await decideDevice(
    mockDevice._id,
    'APPROVED',
    { expectedVersion: 1 },
    baseMockContext
  );

  assert.equal(mockDevice.status, 'APPROVED');
  assert.equal(mockDevice.blockedAt, null, 'blockedAt must be explicitly null');
  assert.equal(mockDevice.blockedBy, null, 'blockedBy must be explicitly null');
  assert.equal(mockDevice.decisionReason, null, 'decisionReason must be explicitly null');
  assert.ok(mockDevice.approvedAt instanceof Date, 'approvedAt must be set to Date');
  console.log('✅ decideDevice rules (Root Admin Immunity, Drawer Lock, Null Unsetting) passed all tests');
}

console.log('🎉 ALL SP-04 FEATURE TESTS PASSED (100%)!');
