import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword, isPasswordHash } from '../src/shared/utils/password-hash.js';
import { toEmployeePrivateDto } from '../src/modules/employees/employee.mapper.js';

describe('G07 password security', () => {
  it('uses unique salts and verifies the exact original password', async () => {
    const a = await hashPassword('  Test-كلمة مرور  ');
    const b = await hashPassword('  Test-كلمة مرور  ');
    expect(isPasswordHash(a)).toBe(true);
    expect(a).not.toBe(b);
    expect(a).not.toContain('Test');
    expect(await verifyPassword('  Test-كلمة مرور  ', a)).toBe(true);
    expect(await verifyPassword('Test-كلمة مرور', a)).toBe(false);
  });
  it('fails closed on plaintext and malformed or unbounded hash parameters', async () => {
    expect(await verifyPassword('test', 'test')).toBe(false);
    expect(await verifyPassword('test', 'scrypt$v1$999999999$8$3$00$00')).toBe(false);
    expect(await verifyPassword('test', undefined)).toBe(false);
  });
  it('never returns either credential field in employee responses', () => {
    const dto = toEmployeePrivateDto({ _id: 'e1', name: 'Employee', passwordHash: 'hash', passwordPlainText: 'secret' }, { permissions: ['employees.password.view'] }, { revealPassword: true });
    expect(JSON.stringify(dto)).not.toMatch(/passwordHash|passwordPlainText|secret/);
  });
});
