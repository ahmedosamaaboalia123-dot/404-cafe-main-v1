import { useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { beginOperation, finishOperation } from "@/api/idempotency";
import { customerOrdersApi } from "@/modules/customer/api/customerOrders.api";
import { customerStorage } from "@/modules/customer/services/customerStorage";
import { saveBackendOrder } from "@/modules/customer/orders/services/customerOrdersService";
import { setLastOrder } from "../services/checkoutCustomerService";
import { normalizeCustomerAddress, resolveOrderItems } from "../services/orderGateway";

// Keep the request from hanging forever when the network is flaky.
const API_TIMEOUT_MS = 30_000;
const CONFLICT_CODES = ["OPERATION_PREVIOUSLY_FAILED", "DUPLICATE_VALUE"];

export function useCreatePublicOrder(options = {}) {
  const scope = useRef(`customer:checkout:${globalThis.crypto?.randomUUID?.() || Date.now()}`);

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

      // Sends with the current key. Whenever the server gives a definite
      // answer (success or rejection) the key is dropped, so the next submit
      // creates a new one. A network timeout keeps the key for a safe retry.
      const send = async () => {
        const key = beginOperation(scope.current);
        try {
          const response = await customerOrdersApi.checkout(body, key, {
            timeout: API_TIMEOUT_MS,
          });
          finishOperation(scope.current);
          return response;
        } catch (error) {
          const status = error?.response?.status;
          const code = error?.code || error?.response?.data?.error?.code;
          if (CONFLICT_CODES.includes(code)) {
            // The key belonged to a previous, different request → retry once
            // with a brand-new key.
            finishOperation(scope.current);
            const retryKey = beginOperation(scope.current);
            try {
              const retried = await customerOrdersApi.checkout(body, retryKey, {
                timeout: API_TIMEOUT_MS,
              });
              finishOperation(scope.current);
              return retried;
            } catch (retryError) {
              if (retryError?.response) finishOperation(scope.current);
              throw retryError;
            }
          }
          // A definite server rejection must never reuse this key.
          if (status) finishOperation(scope.current);
          throw error;
        }
      };

      const result = await send();

      customerStorage.saveProfile({ ...customer, address });
      customerStorage.saveOrderAccess(result.order.publicOrderNumber, {
        ...result.tracking,
        barcodeValue: result.tracking.barcodeValue,
      });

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
  });
}
