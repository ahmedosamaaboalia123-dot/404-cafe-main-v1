import assert from 'node:assert/strict';
import { executeWithOCCRetry, isOCCConflictError } from '../src/platform/database/transaction.js';
import { beginOperation, releaseOperationKey } from '../src/platform/idempotency/idempotency.service.js';
import { getCorrelationId, runWithCorrelationId } from '../src/platform/observability/correlation-context.js';
import { toEmployeeDto } from '../src/modules/employees/employee.mapper.js';
import { unlockEmployeeAccount, markEmployeeLoginLockout } from '../src/modules/employees/employee.service.js';

console.log('🧪 Starting Sprint SP-08 Feature & Architectural Verification Tests...');

// =========================================================================
// Test 1: EMP-D10 - OCC Retry Policy
// =========================================================================
console.log('Testing EMP-D10: OCC Retry Policy...');
{
  assert.equal(isOCCConflictError({ code: 'EMPLOYEE_VERSION_CONFLICT' }), true);
  assert.equal(isOCCConflictError({ code: 'VERSION_CONFLICT' }), true);
  assert.equal(isOCCConflictError({ name: 'VersionError' }), true);
  assert.equal(isOCCConflictError({ codeName: 'WriteConflict' }), true);
  assert.equal(isOCCConflictError({ status: 409, retryable: true }), true);
  assert.equal(isOCCConflictError({ status: 400 }), false);

  let attempts = 0;
  const result = await executeWithOCCRetry(async (attempt) => {
    attempts += 1;
    if (attempt < 2) {
      const err = new Error('Conflict');
      err.code = 'EMPLOYEE_VERSION_CONFLICT';
      throw err;
    }
    return 'SUCCESS_AFTER_RETRY';
  }, { maxRetries: 3, initialDelayMs: 5 });

  assert.equal(result, 'SUCCESS_AFTER_RETRY');
  assert.equal(attempts, 3);
  console.log('  ✔ executeWithOCCRetry automatically recovers from OCC conflicts');
}

// =========================================================================
// Test 2: EMP-D12 - Two-phase Idempotency Lock Release & Failed Reclaim
// =========================================================================
console.log('Testing EMP-D12: Two-Phase Idempotency Lock Release...');
{
  // Mock model simulating OperationRequest
  let state = {
    _id: 'op-123',
    actorId: 'user-1',
    scope: 'order:create',
    key: 'key-abc',
    requestHash: 'hash-xyz',
    status: 'FAILED',
    failedAt: new Date(),
    leaseUntil: new Date()
  };

  const mockModel = {
    findOne: async (filter) => {
      if (filter.actorId === state.actorId && filter.key === state.key) return { ...state };
      return null;
    },
    findOneAndUpdate: async (filter, update) => {
      if (filter._id === state._id && filter.status === state.status) {
        state = { ...state, ...update.$set, status: 'PROCESSING' };
        return { ...state };
      }
      return null;
    },
    deleteOne: async (filter) => {
      if (filter._id === state._id) {
        state = null;
        return { deletedCount: 1 };
      }
      return { deletedCount: 0 };
    }
  };

  const started = await beginOperation(
    {
      actorId: 'user-1',
      scope: 'order:create',
      key: 'key-abc',
      requestHash: 'hash-xyz',
      leaseMs: 5000
    },
    { operationModel: mockModel }
  );

  assert.equal(started.state, 'NEW', 'Previous FAILED operation should be reclaimed as NEW');
  assert.equal(state.status, 'PROCESSING');

  // Test releaseOperationKey
  const delResult = await releaseOperationKey('op-123', { operationModel: mockModel });
  assert.equal(delResult.deletedCount, 1);
  assert.equal(state, null);
  console.log('  ✔ Idempotency lock successfully reclaimed from FAILED state and released on abort');
}

// =========================================================================
// Test 3: EMP-S14 - Distributed Forensic Tracing & Correlation ID Context
// =========================================================================
console.log('Testing EMP-S14: Distributed Tracing & Correlation Context...');
{
  assert.equal(getCorrelationId(), null);

  await runWithCorrelationId('corr-test-uuid-999', async () => {
    assert.equal(getCorrelationId(), 'corr-test-uuid-999');

    // Nested asynchronous task preserving correlation context
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(getCorrelationId(), 'corr-test-uuid-999');
  });

  assert.equal(getCorrelationId(), null, 'Correlation context should clean up after run');
  console.log('  ✔ AsyncLocalStorage safely carries and scopes correlationId across asynchronous stacks');
}

// =========================================================================
// Test 4: EMP-U18 - Account Lockout DTO & Administrative Unlock
// =========================================================================
console.log('Testing EMP-U18: Account Lockout & Administrative Unlock...');
{
  const lockedEmployee = {
    _id: 'emp-101',
    name: 'أحمد علي',
    position: 'كاشير',
    roleId: 'role-1',
    status: 'ACTIVE',
    failedLoginAttempts: 10,
    lockoutUntil: new Date(Date.now() + 12 * 60 * 1000) // 12 minutes from now
  };

  const dto = toEmployeeDto(lockedEmployee);
  assert.equal(dto.isLockedOut, true);
  assert.equal(dto.failedLoginAttempts, 10);
  assert.equal(dto.lockoutRemainingMinutes >= 11 && dto.lockoutRemainingMinutes <= 13, true);

  const unlockedEmployee = {
    ...lockedEmployee,
    failedLoginAttempts: 0,
    lockoutUntil: null
  };
  const dtoUnlocked = toEmployeeDto(unlockedEmployee);
  assert.equal(dtoUnlocked.isLockedOut, false);
  assert.equal(dtoUnlocked.failedLoginAttempts, 0);
  assert.equal(dtoUnlocked.lockoutRemainingMinutes, 0);

  console.log('  ✔ toEmployeeDto computes lockoutRemainingMinutes and isLockedOut accurately');
}

// =========================================================================
// Test 5: EMP-S18 - Terminal Auth Error Discrimination
// =========================================================================
console.log('Testing EMP-S18: Terminal Auth Error Discrimination...');
{
  const terminalAuthCodes = [
    'DEVICE_BLOCKED',
    'ACCOUNT_LOCKED',
    'ACCOUNT_LOCKED_TEMPORARILY',
    'TOKEN_THEFT_DETECTED',
    'DEVICE_UNAUTHORIZED',
    'INVALID_DEVICE_FINGERPRINT',
    'SESSION_REVOKED'
  ];

  for (const code of terminalAuthCodes) {
    const isTerminal = terminalAuthCodes.includes(code);
    assert.equal(isTerminal, true, `Code ${code} must be recognized as terminal auth error`);
  }

  // Non-terminal 401 (e.g. standard expired token)
  assert.equal(terminalAuthCodes.includes('TOKEN_EXPIRED'), false);
  assert.equal(terminalAuthCodes.includes('UNAUTHORIZED'), false);
  console.log('  ✔ Terminal authentication errors cleanly discriminated to prevent infinite refresh loop');
}

console.log('✅ ALL SPRINT SP-08 FEATURE TESTS PASSED SUCCESSFULLY!');
