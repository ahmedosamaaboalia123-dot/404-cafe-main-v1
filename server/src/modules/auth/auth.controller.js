import { browserAuthRequest, writeBrowserRefresh, readBrowserRefresh, clearBrowserRefresh } from './browser-session.js';
import { ApiError } from '../../platform/http/api-error.js';
import { login, logout, refreshSession } from './auth.service.js';
import { sendAccepted, sendSuccess } from '../../platform/http/response.js';

const contextFrom = (req, dependencies) => ({
  config: dependencies.config,
  requestId: req.requestId,
  ip: req.ip,
  userAgent: req.get('user-agent'),
  actorId: req.auth?.actorId,
  ...dependencies.serviceContext
});
export function createAuthController(dependencies) {
  return {
    login: async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const marker = browserAuthRequest(req, dependencies.config);
      const result = await login(req.validated.body, contextFrom(req, dependencies));
      if (result.httpStatus === 202)
        return sendAccepted(res, {
          status: result.status,
          deviceRequestId: result.deviceRequestId,
          pollAfterSeconds: result.pollAfterSeconds
        });
      const response = { ...result };
      delete response.httpStatus;
      delete response.permissionKeys;
      if (marker) {
        writeBrowserRefresh(res, marker, response.auth.refreshToken, dependencies.config);
        const { refreshToken: _secret, ...publicAuth } = response.auth;
        response.auth = publicAuth;
      }
      return sendSuccess(res, response);
    },
    refresh: async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const marker = browserAuthRequest(req, dependencies.config);
      const refreshToken = marker ? readBrowserRefresh(req, marker, dependencies.config) : req.validated.body.refreshToken;
      if (!refreshToken || (marker && req.validated.body.refreshToken)) throw new ApiError({ code: 'INVALID_REFRESH_TOKEN', status: 401, messageAr: 'جلسة التحديث غير صالحة' });
      const result = await refreshSession(refreshToken, contextFrom(req, dependencies));
      if (!marker) return sendSuccess(res, result);
      writeBrowserRefresh(res, marker, result.refreshToken, dependencies.config);
      const { refreshToken: _secret, ...publicResult } = result;
      return sendSuccess(res, publicResult);
    },
    logout: async (req, res) => {
      const marker = browserAuthRequest(req, dependencies.config);
      if (!marker) return sendSuccess(res, await logout(req.validated.body, contextFrom(req, dependencies)));
      if (req.validated.body.refreshToken) throw new ApiError({ code: 'VALIDATION_ERROR', status: 422, messageAr: 'بيانات تسجيل الخروج غير صالحة' });
      const token = readBrowserRefresh(req, marker, dependencies.config);
      if (token) await logout({ refreshToken: token, allSessions: req.validated.body.allSessions }, contextFrom(req, dependencies));
      clearBrowserRefresh(res, marker, dependencies.config);
      return sendSuccess(res, { revoked: true });
    }
  };
}
