import { afterEach, describe, expect, it, vi } from "vitest";
import { customerOrdersApi } from "@/modules/customer/api/customerOrders.api";
import { v1Client } from "@/api/v1Client";

vi.mock("@/api/v1Client", () => ({ v1Client: { post: vi.fn() } }));

const slot = "caffee_404_public_op:" + encodeURIComponent(JSON.stringify(["public-orders.append", "ORD-TEST"]));
afterEach(() => { localStorage.removeItem(slot); vi.clearAllMocks(); });

describe("G03 public action API identity", () => {
  it("persists the actual outbound key before dispatch and blocks a repeat after network loss", async () => {
    const body = { items: [], expectedVersion: 2 };
    v1Client.post.mockImplementation(async (_path, _body, config) => {
      const saved = JSON.parse(localStorage.getItem(slot));
      expect(config.headers["Idempotency-Key"]).toBe(saved.key);
      expect(config.headers["X-Order-Action-Token"]).toBe("test-action-token");
      expect(config.skipAdminAuth).toBe(true);
      throw { code: "NETWORK_ERROR" };
    });
    await expect(customerOrdersApi.addItems("ORD-TEST", body, "test-action-token")).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    await expect(customerOrdersApi.addItems("ORD-TEST", body, "test-action-token")).rejects.toMatchObject({ unknownOutcome: true });
    expect(v1Client.post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(slot))).not.toHaveProperty("token");
  });
});
