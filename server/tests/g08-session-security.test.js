import { describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { signAccessToken, verifyAccessToken } from '../src/shared/utils/hash-token.js';
import { isSessionIdentityValid, employeeAuth } from '../src/platform/auth/employee-auth.middleware.js';
import { loadEnv, redactConfig } from '../src/config/env.js';

const secret = 'current-secret-for-test-only-32-characters';
const previous = 'previous-secret-for-test-only-32-characters';
const now = 1780000000000;
const claims = { sub: 'e1', sid: 's1', did: 'd1', pv: 1 };
const signed = (header, payload, key = secret) => {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return h + '.' + p + '.' + createHmac('sha256', key).update(h + '.' + p).digest('base64url');
};
const header = { alg: 'HS256', typ: 'JWT', kid: '2026-v1' };
const payload = { ...claims, ver: 2, iss: '404-cafe', aud: '404-cafe-employee', iat: now / 1000, exp: now / 1000 + 900 };
describe('G08 token and session integrity', () => {
  it('issues explicit version, issuer and audience', () => {
    const token = signAccessToken(claims, secret, 900, now);
    expect(verifyAccessToken(token, secret, now)).toMatchObject(payload);
  });
  it.each([{ alg: 'none' }, { alg: 'HS512' }, { typ: 'OTHER' }, { kid: 'unknown' }, { crit: ['custom'] }])('rejects an invalid signed JWT header', changes => {
    expect(() => verifyAccessToken(signed({ ...header, ...changes }, payload), secret, now)).toThrow();
  });
  it.each([{ ver: 1 }, { aud: 'wrong' }, { iss: 'wrong' }, { sid: '' }, { sub: 123 }, { did: null }, { pv: '1' }, { iat: now/1000+100 }, { exp: now/1000+86401 }, { nbf: now/1000+100 }])('rejects an invalid signed claim', changes => {
    expect(() => verifyAccessToken(signed(header, { ...payload, ...changes }), secret, now)).toThrow();
  });
  it('rejects legacy two-part tokens and expired tokens', () => {
    const token = signAccessToken(claims, secret, 900, now);
    expect(() => verifyAccessToken(token.split('.').slice(1).join('.'), secret, now)).toThrow();
    expect(() => verifyAccessToken(token, secret, now + 900000)).toThrow('TOKEN_EXPIRED');
  });
  it('only accepts a previous key by its exact ID before the cutoff', () => {
    const old = signAccessToken(claims, previous, 900, now, { kid: 'old' });
    const options = { kid: 'new', previousKid: 'old', previousSecret: previous, previousUntil: now+30000 };
    expect(verifyAccessToken(old, secret, now, options).sub).toBe('e1');
    expect(() => verifyAccessToken(old, secret, now+30000, options)).toThrow();
    expect(() => verifyAccessToken(old, secret, now, { ...options, previousUntil: undefined })).toThrow();
    expect(() => verifyAccessToken(signed({ ...header, kid: 'new' }, payload, previous), secret, now, options)).toThrow();
  });
  it('requires complete rotation configuration and redacts the previous secret', () => {
    const base = { NODE_ENV: 'test', MONGODB_URI: 'mongodb://localhost/test', AUTH_ACCESS_SECRET: secret };
    expect(() => loadEnv({ ...base, AUTH_PREVIOUS_ACCESS_SECRET: previous })).toThrow();
    const config = loadEnv({ ...base, AUTH_PREVIOUS_ACCESS_SECRET: previous, AUTH_PREVIOUS_ACCESS_KEY_ID: 'old', AUTH_PREVIOUS_ACCESS_UNTIL: new Date(Date.now()+3600000).toISOString() });
    expect(redactConfig(config).auth.previousAccessSecret).toBe('[REDACTED]');
  });
  it('rejects mismatched employee, device and session relationships', () => {
    const e = { _id: 'e1', status: 'ACTIVE' }, d = { _id: 'd1', employeeId: 'e1', status: 'APPROVED' };
    const s = { _id: 's1', employeeId: 'e1', deviceId: 'd1', expiresAt: new Date(now+1000) };
    expect(isSessionIdentityValid(e,d,s,claims,now)).toBe(true);
    expect(isSessionIdentityValid(e,{...d,employeeId:'e2'},s,claims,now)).toBe(false);
    expect(isSessionIdentityValid(e,d,{...s,deviceId:'d2'},claims,now)).toBe(false);
    expect(isSessionIdentityValid({...e,isDeleted:true},d,s,claims,now)).toBe(false);
    expect(isSessionIdentityValid(e,d,{...s,revokedAt:new Date(now)},claims,now)).toBe(false);
  });
});
