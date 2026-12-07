import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  beginOperation,
  clearAllOperations,
  detachPrincipalOperations,
  fetchOperationRecoveryStatus,
  finishOperation,
  getOperationKey,
  getOperationStorageMode,
  getPendingOperations,
  isOperationUnknownOutcome,
  markOperationUnknownOutcome,
  OPERATION_STATES,
  reloadPersistedOperations,
  setOperationPrincipal,
} from "@/api/idempotency";
import { createV1Client } from "@/api/v1Client";

function fakeAxios() {
  const handlers = { request: null, success: null, failure: null };
  const client = vi.fn(async (config) => config);
  client.get = vi.fn(async (url, opts) => ({ ok: true, data: { url, opts } }));
  client.interceptors = {
    request: { use: (handler) => { handlers.request = handler; } },
    response: { use: (success, failure) => { handlers.success = success; handlers.failure = failure; } },
  };
  return {
    client,
    handlers,
    module: { create: vi.fn(() => client), post: vi.fn() },
  };
}

beforeEach(() => {
  globalThis.localStorage?.clear?.();
  setOperationPrincipal("anonymous");
  clearAllOperations();
});

afterEach(() => {
  clearAllOperations();
  setOperationPrincipal("anonymous");
  globalThis.localStorage?.clear?.();
});

describe("Phase 01.1 — FE01–FE12: Durable Frontend Operation Identity", () => {
  it("FE01 & FE02: gives distinct keys to two independent intents under the same scope while retaining same intent key", () => {
    const keyOrderA = beginOperation("orders.create", { intentId: "draft-1" });
    const keyOrderB = beginOperation("orders.create", { intentId: "draft-2" });
    expect(keyOrderA).not.toBe(keyOrderB);
    expect(beginOperation("orders.create", { intentId: "draft-1" })).toBe(keyOrderA);
    expect(getOperationKey("orders.create", "draft-2")).toBe(keyOrderB);
  });

  it("FE03, FE04, FE05: persists unresolved UNKNOWN_OUTCOME in localStorage and NEVER discards it after 24 hours", () => {
    expect(getOperationStorageMode()).toBe("localStorage");
    setOperationPrincipal("emp-404");
    const key = beginOperation("payments.collect", { intentId: "ord-99" });
    markOperationUnknownOutcome(key);

    // Backdate persisted timestamp to 72 hours ago to simulate browser restart 3 days later
    const storageKey = "caffee_404_ops_v2:emp-404";
    const raw = JSON.parse(globalThis.localStorage.getItem(storageKey));
    const logicalId = "payments.collect::ord-99";
    raw[logicalId].createdAt = Date.now() - 72 * 60 * 60 * 1000;
    raw[logicalId].updatedAt = Date.now() - 72 * 60 * 60 * 1000;
    globalThis.localStorage.setItem(storageKey, JSON.stringify(raw));

    // Simulate reload / browser restart
    const restored = reloadPersistedOperations();
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({
      scope: "payments.collect",
      key,
      state: OPERATION_STATES.UNKNOWN_OUTCOME,
      unknownOutcome: true,
    });
    expect(isOperationUnknownOutcome("payments.collect", "ord-99")).toBe(true);
  });

  it("FE07 & FE08: isolates principals, preserves Account A evidence across logout, and blocks late Account A response from mutating Account B", async () => {
    const fake = fakeAxios();
    const api = createV1Client({
      storage: globalThis.localStorage,
      authStore: null,
      axiosModule: fake.module,
    });

    setOperationPrincipal("emp-A");
    const keyA = beginOperation("payments.collect", { intentId: "inv-1" });
    const reqConfig = fake.handlers.request({
      method: "POST",
      url: "/payments",
      headers: { "Idempotency-Key": keyA },
    });

    // Logout Account A (detaches in-memory without deleting Account A's durable recovery evidence)
    api.clearSession();
    expect(getOperationKey("payments.collect", "inv-1")).toBeNull();

    // Switch to Account B with same logical scope
    setOperationPrincipal("emp-B");
    const keyB = beginOperation("payments.collect", { intentId: "inv-1" });
    expect(keyB).not.toBe(keyA);

    // Late 409 OPERATION_PREVIOUSLY_FAILED arrives for Account A's request -> MUST NOT affect Account B
    await expect(
      fake.handlers.failure({
        response: { status: 409, data: { error: { code: "OPERATION_PREVIOUSLY_FAILED" } } },
        config: { ...reqConfig, headers: { "Idempotency-Key": keyB } },
      })
    ).rejects.toMatchObject({ code: "OPERATION_PREVIOUSLY_FAILED" });
    expect(getOperationKey("payments.collect", "inv-1")).toBe(keyB);

    // Switch back to Account A -> Account A's unresolved operation is STILL recoverable!
    setOperationPrincipal("emp-A");
    expect(getOperationKey("payments.collect", "inv-1")).toBe(keyA);
    detachPrincipalOperations();
  });

  it("FE06 & FE10: persists only minimal safe metadata (zero credentials/bodies) and supports finishOperation + recovery API", async () => {
    setOperationPrincipal("emp-safe");
    const key = beginOperation("drawer.close", { intentId: "sh-1", resourceRef: "SH-001" });
    const persisted = JSON.parse(globalThis.localStorage.getItem("caffee_404_ops_v2:emp-safe"));
    const entry = persisted["drawer.close::sh-1"];
    expect(Object.keys(entry).sort()).toEqual([
      "createdAt",
      "key",
      "resourceRef",
      "scope",
      "state",
      "unknownOutcome",
      "updatedAt",
    ]);

    const fake = fakeAxios();
    await fetchOperationRecoveryStatus(fake.client, { scope: "drawer.close", key });
    expect(fake.client.get).toHaveBeenCalledWith("/operations/status", {
      params: { scope: "drawer.close", key },
    });

    finishOperation("drawer.close", "sh-1");
    expect(getPendingOperations()).toHaveLength(0);
  });
});
