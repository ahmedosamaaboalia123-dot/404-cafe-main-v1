import { installMockWebLocks } from "./helpers/webLocks.js";
import { beforeEach as beforeLockTest, afterEach as afterLockTest } from "vitest";
let restoreWebLocks;
beforeLockTest(()=>{restoreWebLocks=installMockWebLocks();});
afterLockTest(()=>restoreWebLocks?.());
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { clearAllOperations, setOperationPrincipal, getPendingOperations, runTrackedOperation, reloadPersistedOperations, verifyPendingOperation, runPublicTrackedOperation, verifyPublicTrackedOperation } from "@/api/idempotency";

beforeEach(() => { setOperationPrincipal("g03-test"); clearAllOperations(); });
afterEach(() => { clearAllOperations(); setOperationPrincipal("anonymous"); });

describe("G03 stable mutation identity", () => {
  it("blocks repeat submission after a lost response even after reload", async () => {
    const execute = vi.fn().mockRejectedValue({ code: "NETWORK_ERROR" });
    await expect(runTrackedOperation("payments.collect", "order-1", execute)).rejects.toBeTruthy();
    const key = getPendingOperations()[0].key;
    reloadPersistedOperations();
    await expect(runTrackedOperation("payments.collect", "order-1", execute)).rejects.toMatchObject({ unknownOutcome: true });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(getPendingOperations()[0].key).toBe(key);
  });
  it("isolates different resources and rotates only after successful completion", async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true });
    await runTrackedOperation("drawer.cash-in", "shift-1", execute);
    await runTrackedOperation("drawer.cash-in", "shift-2", execute);
    await runTrackedOperation("drawer.cash-in", "shift-1", execute);
    expect(new Set(execute.mock.calls.map(([key]) => key)).size).toBe(3);
    expect(getPendingOperations()).toHaveLength(0);
  });
  it("rejects concurrent submissions of the same intent", async () => {
    let resolve;
    const execute = vi.fn(() => new Promise((r) => { resolve = r; }));
    const first = runTrackedOperation("orders.create", "new", execute);
    await expect(runTrackedOperation("orders.create", "new", execute)).rejects.toMatchObject({ code: "OPERATION_IN_PROGRESS" });
    resolve({ ok: true });
    await first;
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it("retains evidence when the account changes during execution", async () => {
    const execute = async () => { setOperationPrincipal("g03-other"); return { ok: true }; };
    await expect(runTrackedOperation("payments.collect", "order-1", execute)).rejects.toMatchObject({ code: "SESSION_CHANGED" });
    expect(getPendingOperations()).toHaveLength(0);
    setOperationPrincipal("g03-test");
    expect(getPendingOperations()).toHaveLength(1);
  });
});

describe("G03 recovery and public checkout", () => {
  it("requires the exact durable terminal record before clearing an uncertain operation", async () => {
    const execute = vi.fn().mockRejectedValue({ code: "NETWORK_ERROR" });
    await expect(runTrackedOperation("payments.collect", "order-1", execute)).rejects.toBeTruthy();
    const entry = getPendingOperations()[0];
    const client = { get: vi.fn().mockResolvedValue({ ok: true, data: { scope: entry.scope, key: entry.key, status: "UNKNOWN_OUTCOME", classification: "MANUAL_REVIEW_REQUIRED" } }) };
    expect(await verifyPendingOperation(client, entry)).toMatchObject({ terminal: false });
    expect(getPendingOperations()).toHaveLength(1);
    client.get.mockResolvedValue({ ok: true, data: { scope: entry.scope, key: "wrong", status: "COMPLETED", classification: "CONFIRMED_COMPLETED" } });
    await expect(verifyPendingOperation(client, entry)).rejects.toMatchObject({ code: "INVALID_API_ENVELOPE" });
    expect(getPendingOperations()).toHaveLength(1);
    client.get.mockResolvedValue({ ok: true, data: { scope: entry.scope, key: entry.key, status: "COMPLETED", classification: "CONFIRMED_COMPLETED" } });
    expect(await verifyPendingOperation(client, entry)).toMatchObject({ terminal: true });
    expect(getPendingOperations()).toHaveLength(0);
  });
  it("blocks uncertain public checkout across employee switches and stores no request body", async () => {
    const slot = "caffee_404_public_op:" + encodeURIComponent(JSON.stringify(["public-orders.create", "test"]));
    globalThis.localStorage.removeItem(slot);
    try {
      const execute = vi.fn().mockRejectedValue({ code: "NETWORK_ERROR" });
      await expect(runPublicTrackedOperation("public-orders.create", "test", execute)).rejects.toBeTruthy();
      expect(Object.keys(JSON.parse(globalThis.localStorage.getItem(slot))).sort()).toEqual(["createdAt", "key"]);
      setOperationPrincipal("g03-other");
      await expect(runPublicTrackedOperation("public-orders.create", "test", execute)).rejects.toMatchObject({ unknownOutcome: true });
      expect(execute).toHaveBeenCalledTimes(1);
    } finally { globalThis.localStorage.removeItem(slot); }
  });
});

it("keeps an uncertain public operation until rollback or explicit completion acknowledgement", async () => {
  const slot = "caffee_404_public_op:" + encodeURIComponent(JSON.stringify(["public-orders.create", "recovery-test"]));
  globalThis.localStorage.removeItem(slot);
  try {
    await expect(runPublicTrackedOperation("public-orders.create", "recovery-test", async () => { throw new Error("lost"); })).rejects.toBeTruthy();
    const inspect = vi.fn().mockResolvedValue({ status: "UNKNOWN_OUTCOME" });
    expect(await verifyPublicTrackedOperation("public-orders.create", "recovery-test", inspect)).toMatchObject({ cleared: false });
    inspect.mockResolvedValue({ status: "COMPLETED", classification: "CONFIRMED_COMPLETED", orderNumber: "P-123" });
    expect(await verifyPublicTrackedOperation("public-orders.create", "recovery-test", inspect)).toMatchObject({ cleared: false, orderNumber: "P-123" });
    expect(await verifyPublicTrackedOperation("public-orders.create", "recovery-test", inspect, { acknowledgeCompleted: true })).toMatchObject({ cleared: true });
    expect(globalThis.localStorage.getItem(slot)).toBeNull();
  } finally { globalThis.localStorage.removeItem(slot); }
});

it("retains unclassified 409 errors instead of assuming rollback", async () => {
  const execute = vi.fn().mockRejectedValue({ status: 409, code: "UNCLASSIFIED_CONFLICT" });
  await expect(runTrackedOperation("payments.collect", "order-2", execute)).rejects.toBeTruthy();
  expect(getPendingOperations()).toHaveLength(1);
  await expect(runTrackedOperation("payments.collect", "order-2", execute)).rejects.toMatchObject({ unknownOutcome: true });
  expect(execute).toHaveBeenCalledTimes(1);
});
