import { describe, expect, it } from 'vitest';
import { createEmployeeContext, createAnonymousContext, hasPermission } from '../../src/platform/auth/auth-context.js';

describe('G11 authorization context', () => {
  it('does not grant permissions injected into the compatibility Set', () => {
    const context = createEmployeeContext({ employeeId: 'e', deviceId: 'd', permissions: ['orders.read'] });
    context.permissionSet.add('*');
    expect(hasPermission(context, 'orders.read')).toBe(true);
    expect(hasPermission(context, 'employees.update')).toBe(false);
  });
  it('rejects injected anonymous permissions', () => {
    const context = createAnonymousContext();
    context.permissionSet.add('*');
    expect(hasPermission(context, 'employees.update')).toBe(false);
  });
  it('preserves explicitly granted wildcard permission', () => {
    const context = createEmployeeContext({ employeeId: 'e', deviceId: 'd', permissions: ['*'] });
    expect(hasPermission(context, 'orders.read')).toBe(true);
  });
});
