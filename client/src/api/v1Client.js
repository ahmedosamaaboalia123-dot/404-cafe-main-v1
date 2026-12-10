import axios from "axios";
import { appConfig } from "@/app/config";
import { useAuthStore } from "@/store/authStore";
import { normalizeApiError } from "./apiError";
import { wireProtectedTransport, resolveProtectedCommand } from "./protectedTransport";
import { assertEnvelope } from "./envelope";
import { cancelAllPendingRequests } from "./requestCancellation";
import {
  detachPrincipalOperations,
  getOperationPrincipalEpoch,
  markOperationUnknownOutcome,
  releaseFailedOperationKey,
  setOperationPrincipal,
} from "./idempotency";
import { updateServerTimeSkew } from "../shared/utils/serverTimeSync";

const stripTrailingSlash = (value) => String(value || "").replace(/\/+$/, "");
const READ_ONLY_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function getHeaderValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") {
    const val = headers.get(name) ?? headers.get(name.toLowerCase());
    if (val) return String(val).trim();
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && v != null && String(v).trim()) {
      return String(v).trim();
    }
  }
  return null;
}

export function classifyRequest(config = {}) {
  const url = String(config?.url || "");
  if (/\/auth\/(?:login|refresh|logout)(?:$|\?)/.test(url)) {
    return "AUTH";
  }
  const method = String(config?.method || "GET").toUpperCase();
  if (READ_ONLY_METHODS.has(method)) {
    return "READ_ONLY";
  }
  const idempotencyKey = getHeaderValue(config?.headers, "Idempotency-Key");
  if (idempotencyKey) {
    return "IDEMPOTENT_MUTATION";
  }
  return "UNPROTECTED_MUTATION";
}

function computeRetryDelayMs(attempt, headers) {
  const retryAfterRaw = getHeaderValue(headers, "Retry-After");
  if (retryAfterRaw) {
    const seconds = Number(retryAfterRaw);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(Math.round(seconds * 1000), 5_000);
    }
  }
  const base = 800 * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(base + jitter, 5_000);
}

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
    // Detach in-memory private state while preserving persisted unresolved recovery
    // evidence scoped to the original principal for future recovery on re-login.
    detachPrincipalOperations();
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
    const auth = authStore?.getState?.();
    const currentUser = auth?.employee ?? auth?.user;
    if (currentUser?.id || currentUser?._id) {
      setOperationPrincipal(String(currentUser.id || currentUser._id));
    }
    if (config._principalEpoch !== undefined && config._principalEpoch !== getOperationPrincipalEpoch()) {
      throw normalizeApiError({ response: { status: 409, data: { error: { code: "SESSION_CHANGED" } } } });
    }
    config._principalEpoch = getOperationPrincipalEpoch();
    const token = storage?.getItem(appConfig.tokenKey);
    config.headers = config.headers || {};
    if (config.skipAdminAuth) {
      if (typeof config.headers.delete === "function") config.headers.delete("Authorization");
      else { delete config.headers.Authorization; delete config.headers.authorization; }
    } else if (token) config.headers.Authorization = `Bearer ${token}`;
    if (!config.headers["X-Request-Id"]) {
      const reqId = createRequestId();
      config.headers["X-Request-Id"] = reqId;
      if (!config.headers["X-Correlation-Id"]) config.headers["X-Correlation-Id"] = reqId;
    }
    // Keep skipAdminAuth on the config for every replay.
    return wireProtectedTransport(config, { client, axiosModule });
  });

  client.interceptors.response.use(
    (response) => {
      if (response.config?._principalEpoch !== undefined && response.config._principalEpoch !== getOperationPrincipalEpoch()) {
        return Promise.reject(normalizeApiError({ response: { status: 409, data: { error: { code: "SESSION_CHANGED" } } } }));
      }
      // HSB-D08: Track server time from HTTP Date header to eliminate client clock drift
      const serverDate = response?.headers?.date || (typeof response?.headers?.get === "function" && response.headers.get("date"));
      if (serverDate) {
        updateServerTimeSkew(serverDate);
      }
      return response.data;
    },
    async (error) => {
      const request = error?.config;
      const requestClass = classifyRequest(request);
      const stale = () => request?._principalEpoch !== undefined && request._principalEpoch !== getOperationPrincipalEpoch();
      const staleError = () => normalizeApiError({ response: { status: 409, data: { error: { code: "SESSION_CHANGED" } } } });
      if (stale()) return Promise.reject(normalizeApiError(error));
      const responseCode = error?.response?.data?.code || error?.response?.data?.error?.code;
      const isRetryableStartup503 =
        error?.response?.status === 503 &&
        (error?.response?.data?.status === "starting" ||
          responseCode === "SERVICE_NOT_READY" ||
          !responseCode);
      const canSafeRetry =
        requestClass === "READ_ONLY" ||
        (requestClass === "IDEMPOTENT_MUTATION" && !request?._g03TransportWired &&
          resolveProtectedCommand(request?.method, request?.url) && responseCode === "SERVICE_NOT_READY");
      if (
        isRetryableStartup503 &&
        canSafeRetry &&
        request &&
        (request._coldStartRetries || 0) < 2
      ) {
        const attempt = request._coldStartRetries || 0;
        request._coldStartRetries = attempt + 1;
        await new Promise((resolve) =>
          setTimeout(resolve, computeRetryDelayMs(attempt, error?.response?.headers))
        );
        if (stale() || request.signal?.aborted) return Promise.reject(staleError());
        return client(request);
      }
      const url = String(request?.url || "");
      const authRequest = /\/auth\/(?:login|refresh)$/.test(url);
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
        !authRequest && requestClass === "READ_ONLY" && !request?.skipAdminAuth &&
        !isTerminalAuthError &&
        !request?._v1Retried &&
        storage?.getItem(appConfig.refreshTokenKey);

      if (canRefresh) {
        request._v1Retried = true;
        const sentAuth = String(request?.headers?.Authorization || request?.headers?.authorization || "");
        const failedAccessToken = sentAuth.startsWith("Bearer ") ? sentAuth.slice(7) : null;
        try {
          const token = await refreshAccessTokenOnce(failedAccessToken);
          if (stale() || request.signal?.aborted) return Promise.reject(staleError());
          request.headers = { ...request.headers, Authorization: `Bearer ${token}` };
          return client(request);
        } catch (refreshError) {
          const refreshStatus = refreshError?.response?.status ?? refreshError?.status;
          // ONLY clear session on definitive 401/403 from /auth/refresh; keep tokens on transient network/timeout/5xx hiccups!
          if (!stale() && (refreshStatus === 401 || refreshStatus === 403 || !storage?.getItem(appConfig.refreshTokenKey))) {
            clearSession();
          }
          return Promise.reject(normalizeApiError(refreshError));
        }
      }
      if (error?.response?.status === 401 && !authRequest && !request?.skipAdminAuth && requestClass === "READ_ONLY") {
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
      let normalized = normalizeApiError(error);
      const mutation = requestClass === "IDEMPOTENT_MUTATION" || requestClass === "UNPROTECTED_MUTATION";
      if (mutation && (!error?.response || Number(normalized.status) >= 500 || ["OPERATION_IN_PROGRESS", "OPERATION_OWNERSHIP_LOST", "OPERATION_ALREADY_COMPLETED"].includes(normalized.code))) {
        normalized = { ...normalized, unknownOutcome: true, retryable: false };
      }
      const idempotencyKey = getHeaderValue(request?.headers, "Idempotency-Key");
      const expectedEpoch = request?._principalEpoch;
      // Preserve keys for ambiguous network failures (ECONNABORTED/timeout, 5xx, OPERATION_IN_PROGRESS,
      // UNKNOWN_OPERATION_OUTCOME, DUPLICATE_VALUE); ONLY release on confirmed server rollback
      // (OPERATION_PREVIOUSLY_FAILED), and NEVER let an old account's late response mutate a new account.
      if (
        error?.response?.status === 409 &&
        normalized.code === "OPERATION_PREVIOUSLY_FAILED"
      ) {
        releaseFailedOperationKey(idempotencyKey, { expectedEpoch });
      } else if (
        idempotencyKey &&
        (normalized.code === "UNKNOWN_OPERATION_OUTCOME" ||
          normalized.unknownOutcome ||
          normalized.code === "REQUEST_TIMEOUT" ||
          normalized.code === "NETWORK_ERROR")
      ) {
        markOperationUnknownOutcome(idempotencyKey, { expectedEpoch });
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
