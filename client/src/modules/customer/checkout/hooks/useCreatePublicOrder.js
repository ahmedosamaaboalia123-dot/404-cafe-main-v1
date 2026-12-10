import { useMutation } from "@tanstack/react-query";
import { runPublicTrackedOperation } from "@/api/idempotency";
import { customerOrdersApi } from "@/modules/customer/api/customerOrders.api";
import { customerStorage } from "@/modules/customer/services/customerStorage";
import { saveBackendOrder } from "@/modules/customer/orders/services/customerOrdersService";
import { setLastOrder } from "../services/checkoutCustomerService";
import { normalizeCustomerAddress, resolveOrderItems } from "../services/orderGateway";

// Keep the request from hanging forever when the network is flaky.
const API_TIMEOUT_MS = 30_000;

export function useCreatePublicOrder(options = {}) {

  return useMutation({
    mutationFn: async ({ fulfillmentType, customer, items }) => {
      const address =
        fulfillmentType === "DELIVERY" ? normalizeCustomerAddress(customer) : "";
      const resolvedItems = await resolveOrderItems(items);
      const body = {
        fulfillmentType,
        customer: {
          name: customer.name.trim(),
          phone: customer.phone.trim(),
          ...(address ? { address } : {}),
        },
        items: resolvedItems,
      };

      const result = await runPublicTrackedOperation("public-orders.create", "checkout", async (key) => {
        const response = await customerOrdersApi.checkout(body, key, { timeout: API_TIMEOUT_MS });
        if (!response?.order?.publicOrderNumber || !response?.tracking?.trackingReadToken ||
          !response?.tracking?.orderActionToken || [response.tracking.trackingReadToken, response.tracking.orderActionToken].includes("[REDACTED]")) {
          throw new Error("Unconfirmed checkout response");
        }
        // Keep the operation pending until the order can be recovered from local history.
        customerStorage.saveOrderAccess(response.order.publicOrderNumber, {
          ...response.tracking, barcodeValue: response.tracking.barcodeValue,
        });
        return response;
      });

      customerStorage.saveProfile({ ...customer, address });

      const confirmed = {
        ...result.order,
        orderNumber: result.order.publicOrderNumber,
        barcodeValue: result.tracking.barcodeValue,
        trackingToken: result.tracking.trackingReadToken,
        actionToken: result.tracking.orderActionToken,
        customer: result.customer,
      };

      const total = Number(result.order?.totals?.total ?? 0) || 0;
      const status = result.order?.status || "CONFIRMED";

      try {
        saveBackendOrder({
          orderNumber: confirmed.orderNumber,
          trackingToken: confirmed.trackingToken,
          phone: customer.phone.trim(),
          name: customer.name.trim(),
          fulfillmentType,
          total,
          status,
          statusText: "جاري التحضير",
          items,
        });
      } catch {}

      // Persist the last order so the tracking page can auto-load it on the
      // next visit (same phone → same data, no re-typing).
      try {
        setLastOrder({
          orderNumber: confirmed.orderNumber,
          trackingToken: confirmed.trackingToken,
          phone: customer.phone.trim(),
          fulfillmentType,
          total,
          createdAt: new Date().toISOString(),
          status,
          version: Number(result.order?.version ?? 0) || 0,
          id: String(result.order?.id || ""),
        });
      } catch {}

      return confirmed;
    },
    ...options,
    retry: false,
  });
}
