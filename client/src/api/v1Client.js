import axios from "axios";
import { appConfig } from "@/app/config";
import { useAuthStore } from "@/store/authStore";
import { normalizeApiError } from "./apiError";
import { assertEnvelope } from "./envelope";
import { cancelAllPendingRequests } from "./requestCancellation";
import { releaseFailedOperationKey } from "./idempotency";
import { updateServerTimeSkew } from "../shared/utils/serverTimeSync";

const stripTrailingSlash = (value) => String(value || "").replace(/\/+$/, "");

export function resolveV1BaseUrl(rawUrl = "/api") {
  const base = stripTrailingSlash(rawUrl) || "/api";
  if (/\/api\/v1$/i.test(base) || /\/v1$/i.test(base)) return base;
  if (/\/api$/i.test(base)) return `${base}/v1`;
  return `${base}/api/v1`;
}

export function createRequestId() {
  return globalThis.crypto?.randomUUID?.() || `web-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function createV1Client({
  baseURL = resolveV1BaseUrl(appConfig.apiBaseUrl),
  timeout = 30_000,
  storage = globalThis.localStorage,
  authStore = useAuthStore,
  onAccessToken,
  onSessionCleared,
  axiosModule = axios,
} = {}) {
  const client = axiosModule.create({ baseURL, timeout, headers: { "Content-Type": "application/json" } });
  let refreshPromise = null;
  let sessionEpoch = 0;

  const clearSession = () => {
    sessionEpoch += 1;
    storage?.removeItem(appConfig.tokenKey);
    storage?.removeItem(appConfig.refreshTokenKey);
    storage?.removeItem("auth_session");
    authStore?.getState?.().clearAuth?.();
    cancelAllPendingRequests();
    onSessionCleared?.();
  };

  const withCrossTabLock = async (fn) => {
    const locks = typeof navigator !== "undefined" ? navigator.locks : null;
    if (locks && typeof locks.request === "function") {
      return locks.request("caffee_404_auth_refresh_lock", fn);
    }
    return fn();
  };

  const refreshAccessTokenOnce = (failedAccessToken = null) => {
    if (refreshPromise) return refreshPromise;
    const epochAtStart = sessionEpoch;
    refreshPromise = withCrossTabLock(async () => {
      // If another tab already refreshed access_token while we waited for the lock, reuse it immediately!
      const latestAccessToken = storage?.getItem(appConfig.tokenKey);
      if (failedAccessToken && latestAccessToken && latestAccessToken !== failedAccessToken) {
        onAccessToken?.(latestAccessToken);
        return latestAccessToken;
      }

      const refreshToken = storage?.getItem(appConfig.refreshTokenKey);
      if (!refreshToken) {
        throw normalizeApiError({ response: { status: 401, data: { code: "REFRESH_TOKEN_MISSING", messageAr: "انتهت الجلسة" } } });
      }

      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await axiosModule.post(`${baseURL}/auth/refresh`, { refreshToken }, { timeout });
          // HSB-S11: Abort if logout/clearSession occurred while refresh request was in flight
          const activeRefreshToken = storage?.getItem(appConfig.refreshTokenKey);
          if (!activeRefreshToken || sessionEpoch !== epochAtStart) {
            throw new Error("Session terminated during refresh");
          }
          const data = assertEnvelope(response.data).data;
          if (!data?.accessToken || !data?.refreshToken) throw new Error("Refresh response is incomplete");
          storage?.setItem(appConfig.tokenKey, data.accessToken);
          storage?.setItem(appConfig.refreshTokenKey, data.refreshToken);
          onAccessToken?.(data.accessToken);
          return data.accessToken;
        } catch (err) {
          lastErr = err;
          const status = err?.response?.status;
          const code = err?.response?.data?.code || err?.response?.data?.error?.code;
          // Another tab JUST rotated the token (409 REFRESH_IN_PROGRESS): wait briefly and pick up the fresh token from storage
          if (status === 409 && code === "REFRESH_IN_PROGRESS") {
            await new Promise((resolve) => setTimeout(resolve, 350));
            const updatedAccess = storage?.getItem(appConfig.tokenKey);
            if (updatedAccess && updatedAccess !== failedAccessToken) {
              onAccessToken?.(updatedAccess);
              return updatedAccess;
            }
          }
          // Transient cold-start 503 or network hiccup: retry once instead of killing the session
          if (attempt === 0 && (!status || status >= 500 || status === 409)) {
            await new Promise((resolve) => setTimeout(resolve, 800));
            continue;
          }
          throw err;
        }
      }
      throw lastErr;
    }).finally(() => { refreshPromise = null; });
    return refreshPromise;
  };

  client.interceptors.request.use((config) => {
    const token = storage?.getItem(appConfig.tokenKey);
    config.headers = config.headers || {};
    if (token && !config.skipAdminAuth) config.headers.Authorization = `Bearer ${token}`;
    if (!config.headers["X-Request-Id"]) {
      const reqId = createRequestId();
      config.headers["X-Request-Id"] = reqId;
      if (!config.headers["X-Correlation-Id"]) config.headers["X-Correlation-Id"] = reqId;
    }
    delete config.skipAdminAuth;
    return config;
  });

  client.interceptors.response.use(
    (response) => {
      // HSB-D08: Track server time from HTTP Date header to eliminate client clock drift
      const serverDate = response?.headers?.date || (typeof response?.headers?.get === "function" && response.headers.get("date"));
      if (serverDate) {
        updateServerTimeSkew(serverDate);
      }
      return response.data;
    },
    async (error) => {
      const request = error?.config;
      const isColdStart503 =
        error?.response?.status === 503 &&
        (error?.response?.data?.status === "starting" || !error?.response?.data?.error?.code);
      if (isColdStart503 && request && (request._coldStartRetries || 0) < 2) {
        request._coldStartRetries = (request._coldStartRetries || 0) + 1;
        await new Promise((resolve) => setTimeout(resolve, 1200));
        return client(request);
      }
      const url = String(request?.url || "");
      const authRequest = /\/auth\/(?:login|refresh)$/.test(url);
      const responseCode = error?.response?.data?.code || error?.response?.data?.error?.code;
      // EMP-S18: Discriminate terminal auth errors and break refresh loops immediately
      const isTerminalAuthError = [
        "DEVICE_BLOCKED",
        "ACCOUNT_LOCKED",
        "ACCOUNT_LOCKED_TEMPORARILY",
        "TOKEN_THEFT_DETECTED",
        "DEVICE_UNAUTHORIZED",
        "INVALID_DEVICE_FINGERPRINT",
        "SESSION_REVOKED"
      ].includes(responseCode);

      const canRefresh =
        error?.response?.status === 401 &&
        !authRequest &&
        !isTerminalAuthError &&
        !request?._v1Retried &&
        storage?.getItem(appConfig.refreshTokenKey);

      if (canRefresh) {
        request._v1Retried = true;
        const sentAuth = String(request?.headers?.Authorization || request?.headers?.authorization || "");
        const failedAccessToken = sentAuth.startsWith("Bearer ") ? sentAuth.slice(7) : null;
        try {
          const token = await refreshAccessTokenOnce(failedAccessToken);
          request.headers = { ...request.headers, Authorization: `Bearer ${token}` };
          return client(request);
        } catch (refreshError) {
          const refreshStatus = refreshError?.response?.status ?? refreshError?.status;
          // ONLY clear session on definitive 401/403 from /auth/refresh; keep tokens on transient network/timeout/5xx hiccups!
          if (refreshStatus === 401 || refreshStatus === 403 || !storage?.getItem(appConfig.refreshTokenKey)) {
            clearSession();
          }
          return Promise.reject(normalizeApiError(refreshError));
        }
      }
      if (error?.response?.status === 401 && !authRequest) {
        const sentAuth = String(request?.headers?.Authorization || request?.headers?.authorization || "");
        const failedToken = sentAuth.startsWith("Bearer ") ? sentAuth.slice(7) : null;
        const currentStoredToken = storage?.getItem(appConfig.tokenKey);
        // If another tab or concurrent call ALREADY updated access_token, retry once instead of logging out!
        if (failedToken && currentStoredToken && currentStoredToken !== failedToken && !request?._v1TokenSwapped) {
          request._v1TokenSwapped = true;
          request.headers = { ...request.headers, Authorization: `Bearer ${currentStoredToken}` };
          return client(request);
        }
        clearSession();
      }
      const normalized = normalizeApiError(error);
      // Preserve keys for ambiguous network failures (ECONNABORTED/timeout, 5xx, OPERATION_IN_PROGRESS);
      // only rotate a confirmed rejected attempt where the server rolled back.
      if (
        error?.response?.status === 409 &&
        ["OPERATION_PREVIOUSLY_FAILED", "DUPLICATE_VALUE"].includes(normalized.code)
      ) {
        const headers = request?.headers;
        const key = headers?.get?.("Idempotency-Key") ?? headers?.["Idempotency-Key"] ?? headers?.["idempotency-key"];
        releaseFailedOperationKey(key);
      }
      return Promise.reject(normalized);
    },
  );

  return { client, clearSession, refreshAccessTokenOnce };
}

const defaultV1 = createV1Client({
  onAccessToken: (token) => useAuthStore.getState().setAccessToken?.(token),
});
export const v1Client = defaultV1.client;
export const clearV1Session = defaultV1.clearSession;
export const refreshV1AccessTokenOnce = defaultV1.refreshAccessTokenOnce;
export default v1Client;
