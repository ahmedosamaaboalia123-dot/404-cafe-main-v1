import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ordersApi } from "../api/orders.api";
import { queryKeys } from "@/api/queryKeys";

export const useOpenTableOrder = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tableId, body, idempotencyKey }) =>
      ordersApi.openTableOrder(tableId, body, idempotencyKey),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};

export const useCloseSession = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, body, idempotencyKey }) =>
      ordersApi.sessionClose(sessionId, body, idempotencyKey),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};

export const useCancelSession = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, body, idempotencyKey }) =>
      ordersApi.sessionCancel(sessionId, body, idempotencyKey),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};

export const useTransferSession = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, body, idempotencyKey }) =>
      ordersApi.sessionTransfer(sessionId, body, idempotencyKey),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};

export const useVoidTableOrderItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, body, idempotencyKey }) =>
      ordersApi.sessionVoidItem(sessionId, body, idempotencyKey),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};

export const useReserveTable = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tableId, body, idempotencyKey }) =>
      ordersApi.reserveTable(tableId, body, idempotencyKey),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};

export const useReleaseReservation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tableId, body, idempotencyKey }) =>
      ordersApi.releaseReservation(tableId, body, idempotencyKey),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.tables.board });
    }
  });
};
