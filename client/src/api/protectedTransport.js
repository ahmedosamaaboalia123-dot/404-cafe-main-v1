import policy from "./protected-command-policy.json";
import { digestOperationIdentity, getOperationPrincipal, getOperationPrincipalEpoch, runAdminCommand, runPublicCommand } from "./idempotency";
import { normalizeApiError } from "./apiError";
import { customerStorage } from "@/modules/customer/services/customerStorage";

const compiled = policy.map((entry) => ({ ...entry, segments: entry.path.split("/").filter(Boolean) }))
  .sort((a, b) => a.segments.filter(p => p.startsWith(":")).length - b.segments.filter(p => p.startsWith(":")).length);
export function resolveProtectedCommand(method, url) {
  const raw = String(url || "");
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("//")) return null;
  const pathname = raw.split(/[?#]/, 1)[0].replace(/^\/?(?:api\/)?v1(?=\/)/, "").replace(/\/$/, "");
  const segments = pathname.split("/").filter(Boolean);
  for (const entry of compiled) {
    if (entry.method !== String(method || "GET").toUpperCase() || entry.segments.length !== segments.length) continue;
    const params = [];
    if (!entry.segments.every((part, i) => {
      if (!part.startsWith(":")) return part === segments[i];
      try { params.push(decodeURIComponent(segments[i])); return true; } catch { return false; }
    })) continue;
    return { ...entry, params, pathname: "/" + segments.join("/"), resource: params.map(encodeURIComponent).join("/") || "new" };
  }
  return null;
}
const get = (headers, name) => typeof headers?.get === "function" ? headers.get(name) : Object.entries(headers || {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
const set = (headers, name, value) => typeof headers.set === "function" ? headers.set(name, value) : headers[name] = value;
const remove = (headers, name) => {
  if (typeof headers.delete === "function") headers.delete(name);
  else for (const key of Object.keys(headers)) if (key.toLowerCase() === name.toLowerCase()) delete headers[key];
};
function parseBody(data) {
  if (typeof data === "string") { try { return JSON.parse(data); } catch { return null; } }
  return data;
}
function unknown(message) { return { normalizedApiError: true, status: 409, code: "UNKNOWN_OPERATION_OUTCOME", unknownOutcome: true, retryable: false, message }; }
function assertSuccess(response) {
  const envelope = parseBody(response?.data);
  if (!envelope || envelope.ok !== true || !("data" in envelope)) throw unknown("استجابة غير مؤكدة؛ تحقق من العملية");
  return envelope.data;
}

// Transport boundary for every protected route, even when no React Query
// wrapper owns the call. No request reaches the adapter before durable identity.
export function wireProtectedTransport(config, { client, axiosModule, legacy = false }) {
  const command = resolveProtectedCommand(config.method, config.url);
  if (!command || typeof axiosModule?.getAdapter !== "function" || config._g03TransportWired) return config;
  config._g03TransportWired = true;
  const originalAdapter = axiosModule.getAdapter(config.adapter ?? client.defaults.adapter);
  const epoch = getOperationPrincipalEpoch();
  const prefix = legacy ? "/v1" : "";
  if (legacy && !/^\/?(?:api\/)?v1\//.test(String(config.url))) config.url = prefix + command.pathname + (String(config.url).match(/\?.*$/)?.[0] || "");
  const audience = command.audience;
  if (audience !== "employee") {
    config.skipAdminAuth = true;
    config._publicRequest = true;
    remove(config.headers, "Authorization");
  }
  config.adapter = async (request) => {
    let body = parseBody(request.data);
    if (command.scope === "media.upload") {
      const file = request.data?.get?.("image");
      if (!file || typeof file.arrayBuffer !== "function" || !globalThis.crypto?.subtle) throw { normalizedApiError: true, status: 422, code: "VALIDATION_ERROR", message: "ملف الصورة مطلوب" };
      const digest = await globalThis.crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      body = { sha256: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join(""), size: file.size };
      // Keep a single open upload slot per principal, including across reloads.
      // Do not serialize binary contents into browser storage.
    }
    const supplied = get(request.headers, "Idempotency-Key");
    const tableToken = get(request.headers, "X-Table-Token");
    const actionToken = get(request.headers, "X-Order-Action-Token");
    const resource = command.resource;
    const isEmployee = audience === "employee";
    if (isEmployee && (getOperationPrincipal() === "anonymous" || epoch !== getOperationPrincipalEpoch())) throw unknown("يلزم تسجيل الدخول والتحقق من الحساب");
    const shared = audience !== "checkout";
    const ack = async (key) => {
      if (!shared) return;
      if (isEmployee && epoch !== getOperationPrincipalEpoch()) throw unknown("تغير الحساب؛ راجع العملية من الحساب السابق");
      const result = isEmployee
        ? await client.post(prefix + "/operations/acknowledge", { scope: command.scope, key }, { _principalEpoch: epoch })
        : audience === "guest"
          ? await client.post(prefix + "/table-experience/operation-status", { scope: command.scope, recoveryToken: key, acknowledge: true }, { skipAdminAuth: true, headers: { "X-Table-Token": tableToken } })
          : await client.post(prefix + "/public-orders/" + encodeURIComponent(command.params[0]) + "/operation-status", { scope: command.scope, recoveryToken: key, acknowledge: true }, { skipAdminAuth: true, headers: { "X-Order-Action-Token": actionToken } });
      if (result?.ok !== true || result.data?.scope !== command.scope || result.data?.key !== key ||
        !["COMPLETED", "FAILED"].includes(result.data?.status)) throw unknown("تعذر تأكيد حجز العملية");
      return result.data;
    };
    const send = async (key) => {
      if (isEmployee && epoch !== getOperationPrincipalEpoch()) throw unknown("تغير الحساب قبل الإرسال");
      set(request.headers, "Idempotency-Key", key);
      if (shared) set(request.headers, "X-Operation-Intent-Mode", "shared-v1");
      let response;
      try { response = await originalAdapter(request); }
      catch (error) {
        if (typeof error?.response?.data === "string") error.response.data = parseBody(error.response.data) ?? error.response.data;
        const normalized = normalizeApiError(error);
        if (shared && normalized.status >= 400 && normalized.status < 500 &&
          !["OPERATION_SLOT_OCCUPIED", "IDEMPOTENCY_KEY_REUSED", "OPERATION_IN_PROGRESS", "UNKNOWN_OPERATION_OUTCOME", "OPERATION_OWNERSHIP_LOST"].includes(normalized.code)) {
          try {
            const confirmed = await ack(key);
            if (confirmed?.status === "FAILED") normalized.confirmedRollback = true;
            else if (confirmed?.status === "COMPLETED") throw unknown("ثبت تنفيذ العملية؛ راجع النتيجة");
          } catch (ackError) {
            if (ackError?.code !== "OPERATION_NOT_FOUND" && ackError?.response?.status !== 404) throw unknown("تعذر تأكيد نتيجة العملية");
          }
        }
        throw normalized;
      }
      const data = assertSuccess(response);
      if (audience === "checkout") {
        const tracking = data?.tracking;
        if (!data?.order?.publicOrderNumber || !tracking?.trackingReadToken || !tracking?.orderActionToken ||
          [tracking.trackingReadToken, tracking.orderActionToken].includes("[REDACTED]")) throw unknown("راجع حالة الطلب السابق");
        customerStorage.saveOrderAccess(data.order.publicOrderNumber, tracking);
      } else {
        try {
          const confirmed = await ack(key);
          if (confirmed?.status !== "COMPLETED") throw unknown("حالة العملية غير متطابقة");
        } catch { throw unknown("تم استلام نتيجة لكن تعذر تأكيدها؛ راجع العمليات المعلقة"); }
      }
      return response;
    };
    if (isEmployee) return runAdminCommand(command.scope, resource, body, supplied, send);
    if ((audience === "guest" && !tableToken) || (audience === "customer" && !actionToken)) throw unknown("رمز صلاحية الإجراء مطلوب");
    const intent = audience === "checkout" ? "checkout" : audience === "customer" ? String(command.params[0])
      : (await digestOperationIdentity(tableToken)) + ":" + (command.scope === "table-service.create" ? String(body?.type) : command.params[0] || "current");
    return runPublicCommand(command.scope, intent, supplied, send);
  };
  return config;
}
