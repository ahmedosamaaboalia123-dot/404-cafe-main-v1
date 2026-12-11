import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const encode = value => Buffer.from(value).toString('base64url');
const invalid = () => new Error('INVALID_TOKEN');
const MAX_TTL_SECONDS = 86400;
export const ACCESS_CLAIM_VERSION = 2;
const ISSUER = '404-cafe';
const AUDIENCE = '404-cafe-employee';
const DEFAULT_KID = '2026-v1';
const validKid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const hashToken = value => createHash('sha256').update(value).digest('hex');
export const createOpaqueToken = () => randomBytes(48).toString('base64url');

function decodeCanonical(part) {
  if (typeof part !== 'string' || !/^[A-Za-z0-9_-]+$/.test(part)) throw invalid();
  const decoded = Buffer.from(part, 'base64url');
  if (decoded.toString('base64url') !== part) throw invalid();
  return decoded;
}

export function parseTokenClaims(raw) {
  if (!plainObject(raw) || raw.ver !== ACCESS_CLAIM_VERSION ||
      raw.iss !== ISSUER || raw.aud !== AUDIENCE ||
      !validId(raw.sub) || !validId(raw.sid) || !validId(raw.did) ||
      !Number.isSafeInteger(raw.pv) || raw.pv < 1 ||
      !Number.isSafeInteger(raw.iat) || !Number.isSafeInteger(raw.exp) ||
      raw.iat < 0 || raw.exp <= raw.iat || raw.exp - raw.iat > MAX_TTL_SECONDS ||
      (raw.nbf !== undefined && (!Number.isSafeInteger(raw.nbf) || raw.nbf < raw.iat || raw.nbf >= raw.exp)) ||
      (raw.branchId != null && !validId(raw.branchId))) throw new Error('INVALID_CLAIMS');
  return { version: raw.ver, sub: raw.sub, sid: raw.sid, did: raw.did, pv: raw.pv,
    branchId: raw.branchId ?? null, iat: raw.iat, exp: raw.exp, raw };
}

export function signAccessToken(claims, secret, ttlSeconds, now = Date.now(), options = {}) {
  const issuedAt = Math.floor(now / 1000);
  const kid = options.kid ?? DEFAULT_KID;
  if (!validKid(kid) || !Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1 ||
      ttlSeconds > MAX_TTL_SECONDS || typeof secret !== 'string' || secret.length < 32) throw invalid();
  const body = { ...claims, ver: ACCESS_CLAIM_VERSION, iss: ISSUER, aud: AUDIENCE,
    iat: issuedAt, exp: issuedAt + ttlSeconds };
  parseTokenClaims(body);
  const header = encode(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid }));
  const payload = encode(JSON.stringify(body));
  const signature = createHmac('sha256', secret).update(header + '.' + payload).digest('base64url');
  return header + '.' + payload + '.' + signature;
}

// Keys are selected by an exact key ID, never by trying arbitrary fallback
// secrets. Previous-key acceptance requires an explicit absolute expiry.
export function verifyAccessToken(token, secret, now = Date.now(), options = {}) {
  if (typeof token !== 'string' || token.length > 4096 || !Number.isFinite(now) ||
      !plainObject(options)) throw invalid();
  const parts = token.split('.');
  if (parts.length !== 3) throw invalid();
  const [headerPart, payloadPart, sigPart] = parts;
  let header, claims;
  try {
    header = JSON.parse(decodeCanonical(headerPart).toString('utf8'));
    claims = JSON.parse(decodeCanonical(payloadPart).toString('utf8'));
  } catch { throw invalid(); }
  if (!plainObject(header) || header.alg !== 'HS256' || header.typ !== 'JWT' ||
      !validKid(header.kid) || Object.keys(header).some(k => !['alg', 'typ', 'kid'].includes(k))) throw invalid();
  const currentKid = options.kid ?? DEFAULT_KID;
  let key;
  if (header.kid === currentKid) key = secret;
  else if (header.kid === options.previousKid && validKid(options.previousKid) &&
      Number.isFinite(options.previousUntil) && now < options.previousUntil) key = options.previousSecret;
  if (typeof key !== 'string' || key.length < 32) throw invalid();
  const expected = createHmac('sha256', key).update(headerPart + '.' + payloadPart).digest();
  const supplied = decodeCanonical(sigPart);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw invalid();
  parseTokenClaims(claims);
  const seconds = Math.floor(now / 1000);
  if (claims.exp <= seconds) throw new Error('TOKEN_EXPIRED');
  if (claims.iat > seconds + 30 || (claims.nbf !== undefined && claims.nbf > seconds)) throw invalid();
  if (header.kid !== currentKid && claims.iat * 1000 >= options.previousUntil) throw invalid();
  return claims;
}

export function accessTokenKeyOptions(auth = {}) {
  return { kid: auth.accessKeyId ?? DEFAULT_KID, previousKid: auth.previousAccessKeyId,
    previousSecret: auth.previousAccessSecret, previousUntil: auth.previousAccessUntil };
}
