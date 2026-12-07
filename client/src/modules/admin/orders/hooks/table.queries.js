import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/api/queryKeys";
import { ordersApi } from "../api/orders.api";
import { toTablesBoard } from "../adapters/orders.adapter";

export const useTablesBoard = () =>
  useQuery({
    queryKey: queryKeys.tables.board,
    queryFn: async () => toTablesBoard(await ordersApi.tablesBoard()),
    refetchOnWindowFocus: true
  });

export const useTableDetails = (id) =>
  useQuery({
    queryKey: queryKeys.tables.detail(id),
    queryFn: () => ordersApi.table(id),
    enabled: Boolean(id)
  });

export const useSessionDetails = (id) =>
  useQuery({
    queryKey: ["tables", "session", String(id)],
    queryFn: () => ordersApi.session(id),
    enabled: Boolean(id)
  });

export const useTableSummary = (id) =>
  useQuery({
    queryKey: ["tables", "summary", String(id)],
    queryFn: () => ordersApi.tableSummary(id),
    enabled: Boolean(id)
  });
