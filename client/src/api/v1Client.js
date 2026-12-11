import axios from "axios";
import { browserSession, createBrowserSession, browserHeaders, sessionChanged, withAuthLock } from "@/modules/auth/services/browserSession";
import { queryClient } from "./queryClient";
import { disconnectAdminSocket, updateAdminSocketToken } from "@/services/realtime";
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
  session = storage === globalThis.localStorage ? browserSession : createBrowserSession(storage),
  authStore = useAuthStore,
  onAccessToken,
  onSessionCleared,
  axiosModule = axios,
} = {}) {
  const client = axiosModule.create({ baseURL, timeout, headers: { "Content-Type": "application/json" } });
  let refreshPromise = null, refreshMarker = null, sessionEpoch = 0;
  const clearSession = (expected = session.marker(), options = {}) => {
    if (!session.invalidate(expected, options)) return false;
    sessionEpoch += 1;
    detachPrincipalOperations();
    authStore?.getState?.().clearAuth?.();
    cancelAllPendingRequests();
    onSessionCleared?.();
    return true;
  };
  const refreshAccessTokenOnce = (failedAccessToken = null) => {
    const marker = session.marker();
    if (!marker || !session.current()) return Promise.reject(sessionChanged());
    if (refreshPromise && refreshMarker === marker) return refreshPromise;
    const epoch = sessionEpoch, principal = getOperationPrincipalEpoch();
    const valid = () => session.marker() === marker && session.current() && epoch === sessionEpoch && principal === getOperationPrincipalEpoch();
    refreshMarker = marker;
    const promise = withAuthLock(async () => {
      if (!valid()) throw sessionChanged();
      const latest = session.token();
      if (failedAccessToken && latest && latest !== failedAccessToken) return latest;
      if (session.hasPendingRefresh(marker)) {
        // Could be a live refresh in another tab or a crash. Never re-send.
        // Detach only this tab so a legitimate winner can finish.
        clearSession(marker,{localOnly:true});
        throw sessionChanged();
      }
      const attempt = session.beginRefresh(marker);
      try {
        const response = await axiosModule.post(`${baseURL}/auth/refresh`, {}, { timeout, withCredentials: true, headers: browserHeaders(marker) });
        if (!valid() || !session.ownsRefresh(marker,attempt)) throw sessionChanged();
        const data = assertEnvelope(response.data).data;
        if (!data?.accessToken || data.refreshToken !== undefined) throw new Error("Invalid browser refresh response");
        const expected = authStore?.getState?.().employee;
        if (expected && String(expected.id ?? expected._id) !== String(data.employee?.id ?? data.employee?._id)) { clearSession(marker); throw sessionChanged(); }
        session.accept(marker,data.accessToken);
        session.finishRefresh(marker,attempt);
        onAccessToken?.(data.accessToken);
        return data.accessToken;
      } catch(error) {
        if (!valid() || !session.ownsRefresh(marker,attempt)) throw sessionChanged();
        const status=error?.response?.status, code=error?.response?.data?.error?.code;
        if(status===401||status===403)clearSession(marker);
        else if(status===409&&code==="REFRESH_IN_PROGRESS"){session.finishRefresh(marker,attempt);clearSession(marker,{localOnly:true});}
        else clearSession(marker,{uncertain:true});
        throw error;
      }
    });
    refreshPromise=promise;
    const finish=()=>{if(refreshPromise===promise){refreshPromise=null;refreshMarker=null;}};
    promise.then(finish,finish);
    return promise;
  };

  client.interceptors.request.use((config) => {
    const auth = authStore?.getState?.();
    const currentUser = auth?.employee ?? auth?.user;
    if (currentUser?.id || currentUser?._id) {
      setOperationPrincipal(String(currentUser.id || currentUser._id));
    }
    if (!config.skipAdminAuth && !config._publicRequest && config._principalEpoch !== undefined && config._principalEpoch !== getOperationPrincipalEpoch()) {
      throw normalizeApiError({ response: { status: 409, data: { error: { code: "SESSION_CHANGED" } } } });
    }
    config._principalEpoch = getOperationPrincipalEpoch();
    const command = resolveProtectedCommand(config.method, config.url);
    const isPublic = Boolean(config.skipAdminAuth || config._publicRequest || (command && command.audience !== "employee"));
    if (isPublic) config.skipAdminAuth = true;
    if (!isPublic && config._browserMarker !== undefined && config._browserMarker !== session.marker()) throw sessionChanged();
    if (!isPublic && session.marker() && !session.current()) { clearSession(session.marker(), {localOnly:true}); throw sessionChanged(); }
    if (!isPublic) config._browserMarker = session.marker();
    const token = session.token();
    config.headers = config.headers || {};
    if (config.skipAdminAuth || config._publicRequest) {
      if (typeof config.headers.delete === "function") config.headers.delete("Authorization");
      else { delete config.headers.Authorization; delete config.headers.authorization; }
    } else if (token) {
      if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(String(config.url ?? "")) || (config.baseURL && config.baseURL !== baseURL)) throw sessionChanged();
      config.headers.Authorization = `Bearer ${token}`;
    } else {
      if (typeof config.headers.delete === "function") config.headers.delete("Authorization");
      else { delete config.headers.Authorization; delete config.headers.authorization; }
    }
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
      if (!response.config?.skipAdminAuth && ((response.config?._browserMarker !== undefined && (response.config._browserMarker !== session.marker() || (session.marker() && !session.current()))) || (response.config?._principalEpoch !== undefined && response.config._principalEpoch !== getOperationPrincipalEpoch()))) {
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
      const stale = () => !request?.skipAdminAuth && ((request?._browserMarker !== undefined && (request._browserMarker !== session.marker() || (session.marker() && !session.current()))) || (request?._principalEpoch !== undefined && request._principalEpoch !== getOperationPrincipalEpoch()));
      const staleError = () => normalizeApiError({ response: { status: 409, data: { error: { code: "SESSION_CHANGED" } } } });
      if (stale()) return Promise.reject(staleError());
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
      const authRequest = /\/auth\/(?:login|refresh|logout)(?:$|\?)/.test(url);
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
        !request?.noAuthRefresh && session.current();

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
          return Promise.reject(normalizeApiError(refreshError));
        }
      }
      if (error?.response?.status === 401 && !authRequest && !request?.skipAdminAuth && requestClass === "READ_ONLY") {
        const sentAuth = String(request?.headers?.Authorization || request?.headers?.authorization || "");
        const failedToken = sentAuth.startsWith("Bearer ") ? sentAuth.slice(7) : null;
        const currentToken = session.token();
        if (failedToken && currentToken && currentToken !== failedToken && !request?._v1TokenSwapped && !request?.noAuthRefresh) {
          request._v1TokenSwapped = true;
          request.headers = { ...request.headers, Authorization: `Bearer ${currentToken}` };
          return client(request);
        }
        if (session.marker()) clearSession(session.marker());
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
  onAccessToken: (token) => { useAuthStore.getState().setAccessToken?.(token); updateAdminSocketToken(token); },
  onSessionCleared: () => { disconnectAdminSocket(); queryClient.clear(); },
});
export const v1Client = defaultV1.client;
export const clearV1Session = defaultV1.clearSession;
export const refreshV1AccessTokenOnce = defaultV1.refreshAccessTokenOnce;
export default v1Client;
