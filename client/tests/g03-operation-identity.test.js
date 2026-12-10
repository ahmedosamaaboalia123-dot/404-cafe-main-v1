import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { clearAllOperations, setOperationPrincipal, getPendingOperations, runTrackedOperation, reloadPersistedOperations } from "@/api/idempotency";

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
