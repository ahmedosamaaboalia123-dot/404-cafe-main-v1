import { useMutation, useQueryClient } from "@tanstack/react-query";
import { runTrackedOperation, operationIntent } from "@/api/idempotency";
import { ordersApi } from "../api/orders.api";

const useCommand = (scope, fn) => {
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: (value) => runTrackedOperation(scope, operationIntent(value), (key) => fn(value, key)),
    retry: false,
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["orders"] }),
        client.invalidateQueries({ queryKey: ["preparation"] }),
        client.invalidateQueries({ queryKey: ["tables"] }),
        client.invalidateQueries({ queryKey: ["payments"] }),
        client.invalidateQueries({ queryKey: ["invoices"] }),
        client.invalidateQueries({ queryKey: ["order-cases"] })
      ]);
    }
  });
  return {
    ...mutation,
    resetAttempt: () => {
      mutation.reset();
    }
  };
};

export const useCreateOrder = () =>
  useCommand("orders.create", (b, k) => ordersApi.create(b, k));
export const useAddOrderItems = () =>
  useCommand("orders.append", (v, k) => ordersApi.addItems(v.orderId, v.body, k));
export const useCancelOrderItem = () =>
  useCommand("orders.cancel-item", (v, k) => ordersApi.cancelItem(v.orderId, v.itemId, v.body, k));
export const useCancelOrder = () =>
  useCommand("orders.cancel", (v, k) => ordersApi.cancel(v.orderId, v.body, k));
export const useReadyOrderItem = () =>
  useCommand("orders.item-ready", (v, k) => ordersApi.readyItem(v.itemId, v.body, k));
export const useReadyWholeOrder = () =>
  useCommand("orders.ready-all", (v, k) => ordersApi.readyWholeOrder(v.orderId, v.body, k));
export const useCompleteTakeaway = () =>
  useCommand("orders.complete-takeaway", (v, k) => ordersApi.completeTakeaway(v.orderId, v.body, k));
export const useOpenTableOrder = () =>
  useCommand("tables.open-order", (v, k) => ordersApi.tableOrder(v.tableId, v.body, k));
export const useAddSessionItems = () =>
  useCommand("tables.add-items", (v, k) => ordersApi.sessionItems(v.sessionId, v.body, k));
export const useCancelSession = () =>
  useCommand("tables.cancel-session", (v, k) => ordersApi.sessionCancel(v.sessionId, v.body, k));
export const useCloseSession = () =>
  useCommand("tables.close-session", (v, k) => ordersApi.sessionClose(v.sessionId, v.body, k));
export const useReserveTable = () =>
  useCommand("tables.reserve", (v, k) => ordersApi.reserveTable(v.tableId, v.body, k));
export const useReleaseReservation = () =>
  useCommand("tables.release-reservation", (v, k) =>
    ordersApi.releaseReservation(v.tableId, v.body, k)
  );
export const useTransferSession = () =>
  useCommand("tables.transfer", (v, k) => ordersApi.sessionTransfer(v.sessionId, v.body, k));
export const useVoidTableOrderItem = () =>
  useCommand("tables.void-item", (v, k) => ordersApi.sessionVoidItem(v.sessionId, v.body, k));
export const useCollectPayment = () =>
  useCommand("payments.collect", (v, k) => ordersApi.collectPayment(v.orderId, v.body, k));
export const useApproveCancellation = () =>
  useCommand("cancellation:approve", (v, k) => ordersApi.approveCancellation(v.id, v.body, k));
export const useRejectCancellation = () =>
  useCommand("cancellation:reject", (v, k) => ordersApi.rejectCancellation(v.id, v.body, k));
