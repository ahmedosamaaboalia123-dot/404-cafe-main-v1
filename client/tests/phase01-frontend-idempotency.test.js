import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyRequest, createV1Client } from "@/api/v1Client";
import {
  beginOperation,
  clearAllOperations,
  finishOperation,
  getOperationKey,
  isOperationUnknownOutcome,
  markOperationUnknownOutcome,
  setOperationPrincipal,
} from "@/api/idempotency";
import { isUnknownOutcome, normalizeApiError } from "@/api/apiError";
import { shouldRetryQuery } from "@/api/queryClient";

function memoryStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

function fakeAxios() {
  const handlers = { request: null, success: null, failure: null };
  const client = vi.fn(async (config) => config);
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
  setOperationPrincipal("anonymous");
  clearAllOperations();
});

afterEach(() => {
  clearAllOperations();
  setOperationPrincipal("anonymous");
});

describe("Phase 01 — WP-D: Frontend Retry Classification & Idempotency Lifecycle", () => {
  it("classifies requests accurately into READ_ONLY, IDEMPOTENT_MUTATION, UNPROTECTED_MUTATION, and AUTH", () => {
    expect(classifyRequest({ method: "GET", url: "/orders" })).toBe("READ_ONLY");
    expect(classifyRequest({ method: "POST", url: "/orders", headers: { "Idempotency-Key": "k1" } })).toBe("IDEMPOTENT_MUTATION");
    expect(classifyRequest({ method: "POST", url: "/orders", headers: {} })).toBe("UNPROTECTED_MUTATION");
    expect(classifyRequest({ method: "POST", url: "/auth/login" })).toBe("AUTH");
  });

  it("NEVER auto-retries UNPROTECTED_MUTATION on 503 cold-start", async () => {
    const fake = fakeAxios();
    createV1Client({ storage: memoryStorage(), authStore: null, axiosModule: fake.module });
    await expect(
      fake.handlers.failure({
        response: { status: 503, data: { status: "starting" } },
        config: { method: "POST", url: "/orders", headers: {} },
      })
    ).rejects.toMatchObject({ status: 503 });
    expect(fake.client).not.toHaveBeenCalled();
  });

  it("auto-retries IDEMPOTENT_MUTATION on 503 SERVICE_NOT_READY while preserving exact Idempotency-Key and body", async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeAxios();
      createV1Client({ storage: memoryStorage(), authStore: null, axiosModule: fake.module });
      const key = beginOperation("order:create");
      const reqConfig = {
        method: "POST",
        url: "/orders",
        data: { items: [{ id: "p1", qty: 1 }], expectedVersion: 2 },
        headers: { "Idempotency-Key": key },
      };

      const retryPromise = fake.handlers.failure({
        response: { status: 503, data: { error: { code: "SERVICE_NOT_READY" } }, headers: { "Retry-After": "1" } },
        config: reqConfig,
      });
      await vi.advanceTimersByTimeAsync(1100);
      const retried = await retryPromise;
      expect(fake.client).toHaveBeenCalledTimes(1);
      expect(retried.headers["Idempotency-Key"]).toBe(key);
      expect(retried.data).toEqual({ items: [{ id: "p1", qty: 1 }], expectedVersion: 2 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("isolates persisted operation keys per authenticated principal and clears on clearSession", () => {
    setOperationPrincipal("emp-A");
    const keyA = beginOperation("drawer:close");
    expect(getOperationKey("drawer:close")).toBe(keyA);

    setOperationPrincipal("emp-B");
    expect(getOperationKey("drawer:close")).toBeNull();
    const keyB = beginOperation("drawer:close");
    expect(keyB).not.toBe(keyA);

    setOperationPrincipal("emp-A");
    expect(getOperationKey("drawer:close")).toBe(keyA);

    const fake = fakeAxios();
    const api = createV1Client({ storage: memoryStorage(), authStore: null, axiosModule: fake.module });
    api.clearSession();
    expect(getOperationKey("drawer:close")).toBeNull();
  });

  it("marks operation as unknown outcome on 503 UNKNOWN_OPERATION_OUTCOME and retains key", async () => {
    const fake = fakeAxios();
    createV1Client({ storage: memoryStorage(), authStore: null, axiosModule: fake.module });
    const key = beginOperation("payment:record");

    await expect(
      fake.handlers.failure({
        response: {
          status: 503,
          data: {
            ok: false,
            error: {
              code: "UNKNOWN_OPERATION_OUTCOME",
              retryable: false,
              details: { unknownOutcome: true },
            },
          },
        },
        config: { method: "POST", url: "/payments", headers: { "Idempotency-Key": key } },
      })
    ).rejects.toMatchObject({
      code: "UNKNOWN_OPERATION_OUTCOME",
      unknownOutcome: true,
      retryable: false,
    });

    expect(getOperationKey("payment:record")).toBe(key);
    expect(isOperationUnknownOutcome("payment:record")).toBe(true);
    finishOperation("payment:record");
    expect(getOperationKey("payment:record")).toBeNull();
  });

  it("normalizes UNKNOWN_OPERATION_OUTCOME as non-retryable and blocks TanStack Query retries", () => {
    const err = normalizeApiError({
      response: {
        status: 503,
        data: { error: { code: "UNKNOWN_OPERATION_OUTCOME", details: { unknownOutcome: true } } },
      },
    });
    expect(isUnknownOutcome(err)).toBe(true);
    expect(err.retryable).toBe(false);
    expect(shouldRetryQuery(0, err)).toBe(false);

    // Also blocks double-retrying a query already retried by Axios
    const alreadyRetried = normalizeApiError({
      response: { status: 503, data: { error: { code: "SERVICE_NOT_READY", retryable: true } } },
      config: { _coldStartRetries: 1 },
    });
    expect(shouldRetryQuery(0, alreadyRetried)).toBe(false);
  });

  it("supports marking unknown outcome directly by scope", () => {
    beginOperation("purchase:submit");
    markOperationUnknownOutcome("purchase:submit");
    expect(isOperationUnknownOutcome("purchase:submit")).toBe(true);
  });
});
