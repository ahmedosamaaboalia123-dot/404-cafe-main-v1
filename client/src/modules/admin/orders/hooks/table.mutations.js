import { useMutation, useQueryClient } from "@tanstack/react-query";
import { runTrackedOperation, operationIntent } from "@/api/idempotency";
import { ordersApi } from "../api/orders.api";
import { queryKeys } from "@/api/queryKeys";

export const useOpenTableOrder = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (value) =>
      runTrackedOperation("tables.open-order", operationIntent(value), (key) => ordersApi.tableOrder(value.tableId, value.body, key)),
    retry: false,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};

export const useCloseSession = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (value) =>
      runTrackedOperation("tables.close-session", operationIntent(value), (key) => ordersApi.sessionClose(value.sessionId, value.body, key)),
    retry: false,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};

export const useCancelSession = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (value) =>
      runTrackedOperation("tables.cancel-session", operationIntent(value), (key) => ordersApi.sessionCancel(value.sessionId, value.body, key)),
    retry: false,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};

export const useTransferSession = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (value) =>
      runTrackedOperation("tables.transfer", operationIntent(value), (key) => ordersApi.sessionTransfer(value.sessionId, value.body, key)),
    retry: false,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};

export const useVoidTableOrderItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (value) =>
      runTrackedOperation("tables.void-item", operationIntent(value), (key) => ordersApi.sessionVoidItem(value.sessionId, value.body, key)),
    retry: false,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};

export const useReserveTable = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (value) =>
      runTrackedOperation("tables.reserve", operationIntent(value), (key) => ordersApi.reserveTable(value.tableId, value.body, key)),
    retry: false,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};

export const useReleaseReservation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (value) =>
      runTrackedOperation("tables.release-reservation", operationIntent(value), (key) => ordersApi.releaseReservation(value.tableId, value.body, key)),
    retry: false,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};
