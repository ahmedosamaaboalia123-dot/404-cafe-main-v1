import { ApiError } from '../../platform/http/api-error.js';

const MARKER = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{64}$/;
const fail = (code, status = 403) => new ApiError({ code, status, messageAr: 'جلسة المتصفح غير صالحة' });

export function browserAuthRequest(req, config) {
  const mode = req.get('X-Auth-Mode');
  if (mode === undefined) return null;
  const marker = req.get('X-Auth-Session');
  const origin = req.get('Origin');
  if (mode !== 'browser-v1' || !MARKER.test(marker ?? '') || !origin ||
      !config.http?.corsOrigins?.includes(origin)) throw fail('BROWSER_AUTH_ORIGIN_DENIED');
  return marker.toLowerCase();
}

function cookieName(marker, config) {
  return (config.environment === 'production' ? '__Secure-' : '') + 'cafe_refresh_' + marker;
}
function options(config) {
  return { httpOnly: true, secure: config.environment === 'production',
    sameSite: config.auth.cookieSameSite ?? 'lax', path: (config.apiBasePath ?? '/api/v1') + '/auth' };
}
export function writeBrowserRefresh(res, marker, token, config) {
  if (!TOKEN.test(token ?? '')) throw fail('INVALID_REFRESH_TOKEN', 500);
  const maxAge = config.auth.refreshTtlMs ?? (config.auth.refreshTtlHours ?? 168) * 3600000;
  res.cookie(cookieName(marker, config), token, { ...options(config), maxAge });
}
export function clearBrowserRefresh(res, marker, config) {
  res.clearCookie(cookieName(marker, config), options(config));
}
export function readBrowserRefresh(req, marker, config) {
  const name = cookieName(marker, config);
  const matches = String(req.get('Cookie') ?? '').split(';').map(part => part.trim())
    .filter(part => part.startsWith(name + '='));
  if (matches.length !== 1) return null;
  const value = matches[0].slice(name.length + 1);
  return TOKEN.test(value) ? value : null;
}
