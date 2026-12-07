import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const encode = (value) => Buffer.from(value).toString('base64url');
const decode = (value) => Buffer.from(value, 'base64url').toString('utf8');
export const hashToken = (value) => createHash('sha256').update(value).digest('hex');
export const createOpaqueToken = () => randomBytes(48).toString('base64url');

export function signAccessToken(claims, secret, ttlSeconds, now = Date.now(), options = {}) {
  const issuedAt = Math.floor(now / 1000);
  const header = encode(
    JSON.stringify({
      alg: 'HS256',
      typ: 'JWT',
      kid: options.kid || process.env.JWT_KEY_ID || '2026-v1'
    })
  );
  const payload = encode(
    JSON.stringify({ ...claims, iat: issuedAt, exp: issuedAt + ttlSeconds })
  );
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}

export function verifyAccessToken(token, secret, now = Date.now(), fallbackSecret = null) {
  if (typeof token !== 'string') throw new Error('INVALID_TOKEN');
  const parts = token.split('.');

  // RFC 7519 3-part standard JWT: header.payload.signature
  if (parts.length === 3) {
    const [header, payload, signature] = parts;
    const verifyWith = (key) => {
      if (!key) return false;
      const expected = createHmac('sha256', key).update(`${header}.${payload}`).digest();
      const supplied = Buffer.from(signature, 'base64url');
      return expected.length === supplied.length && timingSafeEqual(expected, supplied);
    };

    let isValid = verifyWith(secret);
    if (!isValid && fallbackSecret) {
      isValid = verifyWith(fallbackSecret);
    }
    if (!isValid) throw new Error('INVALID_TOKEN');

    const claims = JSON.parse(decode(payload));
    if (!Number.isInteger(claims.exp) || claims.exp <= Math.floor(now / 1000)) {
      throw new Error('TOKEN_EXPIRED');
    }
    return claims;
  }

  // Backward compatibility: 2-part token: payload.signature
  if (parts.length === 2) {
    const [payload, signature] = parts;
    const verifyWith = (key) => {
      if (!key) return false;
      const expected = createHmac('sha256', key).update(payload).digest();
      const supplied = Buffer.from(signature, 'base64url');
      return expected.length === supplied.length && timingSafeEqual(expected, supplied);
    };

    let isValid = verifyWith(secret);
    if (!isValid && fallbackSecret) {
      isValid = verifyWith(fallbackSecret);
    }
    if (!isValid) throw new Error('INVALID_TOKEN');

    const claims = JSON.parse(decode(payload));
    if (!Number.isInteger(claims.exp) || claims.exp <= Math.floor(now / 1000)) {
      throw new Error('TOKEN_EXPIRED');
    }
    return claims;
  }

  throw new Error('INVALID_TOKEN');
}

// EMP-S15: Multi-version token claims parser supporting backward compatible zero-downtime upgrades
export function parseTokenClaims(rawClaims) {
  if (!rawClaims || typeof rawClaims !== 'object') {
    throw new Error('INVALID_CLAIMS');
  }
  const version = rawClaims.ver || (rawClaims.v ? Number(rawClaims.v) : 1);
  return {
    version,
    sub: String(rawClaims.sub || rawClaims.employeeId || rawClaims.id || ''),
    sid: String(rawClaims.sid || rawClaims.sessionId || ''),
    did: String(rawClaims.did || rawClaims.deviceId || ''),
    pv: Number(rawClaims.pv ?? rawClaims.permissionsVersion ?? 1),
    branchId: rawClaims.branchId || rawClaims.bid || null,
    iat: rawClaims.iat,
    exp: rawClaims.exp,
    raw: rawClaims
  };
}
