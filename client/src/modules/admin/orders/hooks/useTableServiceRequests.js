import { useState, useCallback, useRef, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import { queryKeys } from "@/api/queryKeys";
import { playTableServiceAlert, notifyDesktopAlert } from "@/shared/utils/audioAlert";
import {
  TABLE_SERVICE_ENDPOINTS,
  getTableServiceRequests,
  updateTableServiceRequest,
  acknowledgeTableServiceRequest,
  cancelTableServiceRequest
} from "../services/tableServicesService";

const keyOf = (tab, page, filters = {}) => [
  ...queryKeys.tableServices.list({ tab, page, ...filters })
];

// TSV-C10: Clean helper to generate fresh idempotency keys without code duplication
const makeIdempotencyKey = () =>
  globalThis.crypto?.randomUUID?.() ||
  `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

const formatServiceError = (e) => {
  const status = e?.response?.status;
  if (status === 409) return e?.response?.data?.error?.messageAr || "تم تحديث الطلب من شاشة أخرى، جاري المزامنة...";
  if (status === 429) return "تم إرسال طلبات كثيرة جداً، يرجى الانتظار قليلاً";
  if (status === 404) return "طلب الخدمة غير موجود أو تم حذفه";
  return e?.response?.data?.error?.messageAr || e?.message || "حدث خطأ غير متوقع";
};

export function useTableServiceRequests(tab = "open", page = 1, filters = {}) {
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState("");

  const query = useQuery({
    queryKey: keyOf(tab, page, filters),
    queryFn: () => getTableServiceRequests(tab, page, filters),
    placeholderData: (previous) => previous,
    // TSV-D14: 30s polling fallback if realtime socket disconnects silently
    refetchInterval: 30_000,
    refetchIntervalInBackground: false
  });

  const debounceRef = useRef(null);
  useEffect(() => () => clearTimeout(debounceRef.current), []);

  const handleRealtimeEvent = useCallback((event) => {
    playTableServiceAlert();
    const tableNo = event?.payload?.tableNumber || event?.payload?.tableNumberSnapshot;
    const type = event?.payload?.type;
    const isRepeat = event?.eventName === "table-service.repeated";
    notifyDesktopAlert(isRepeat ? "تنبيه متكرر على خدمة طاولة!" : "نداء خدمة طاولة جديد", {
      body: tableNo
        ? `طاولة رقم ${tableNo} ${isRepeat ? "كررت النداء" : "طلبت خدمة"}: ${type || "نداء ويتر"}`
        : "طلب خدمة صالة جديد"
    });
    // TSV-D07 & TSV-D15: Debounce invalidation (300ms) to prevent stampede & double-fetch
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tableServices.all });
    }, 300);
  }, [queryClient]);

  useRealtimeRoom({
    scope: "table-services:list",
    rooms: ["admin:table-services"],
    enabled: true,
    onEvent: handleRealtimeEvent
  });

  const mutation = useMutation({
    mutationFn: ({ id, expectedVersion, resolutionNote }) => {
      return updateTableServiceRequest(id, expectedVersion, resolutionNote, `resolve:${id}:${expectedVersion}`);
    },
    onSuccess: async () => {
      setActionError("");
      await queryClient.invalidateQueries({ queryKey: queryKeys.tableServices.all });
    },
    onError: async (e) => {
      setActionError(formatServiceError(e));
      // TSV-F19: Auto re-fetch cache on OCC 409 conflict so the card refreshes with latest version
      if (e?.response?.status === 409) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.tableServices.all });
      }
    }
  });

  const ackMutation = useMutation({
    mutationFn: ({ id, expectedVersion, note }) => {
      return acknowledgeTableServiceRequest(id, expectedVersion, note, `ack:${id}:${expectedVersion}`);
    },
    onSuccess: async () => {
      setActionError("");
      await queryClient.invalidateQueries({ queryKey: queryKeys.tableServices.all });
    },
    onError: async (e) => {
      setActionError(formatServiceError(e));
      // TSV-F19: Auto re-fetch cache on OCC 409 conflict so the card refreshes with latest version
      if (e?.response?.status === 409) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.tableServices.all });
      }
    }
  });

  const cancelMutation = useMutation({
    mutationFn: ({ id, expectedVersion, reason }) => {
      return cancelTableServiceRequest(id, expectedVersion, reason, `cancel:${id}:${expectedVersion}`);
    },
    onSuccess: async () => {
      setActionError("");
      await queryClient.invalidateQueries({ queryKey: queryKeys.tableServices.all });
    },
    onError: async (e) => {
      setActionError(e?.response?.data?.error?.messageAr || e.message);
      if (e?.response?.status === 409) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.tableServices.all });
      }
    }
  });

  const data = query.data || {};
  const services = tab === "completed" ? data.completedRequests || [] : data.openRequests || [];

  const changeStatus = useCallback(async (id, expectedVersion, resolutionNote) => {
    if (mutation.isPending) return;
    await mutation.mutateAsync({ id, expectedVersion, resolutionNote });
  }, [mutation]);

  const acknowledge = useCallback(async (id, expectedVersion, note) => {
    if (ackMutation.isPending) return;
    await ackMutation.mutateAsync({ id, expectedVersion, note });
  }, [ackMutation]);

  const cancelService = useCallback(async (id, expectedVersion, reason = "تم إلغاء الطلب من الإدارة") => {
    if (cancelMutation.isPending) return;
    await cancelMutation.mutateAsync({ id, expectedVersion, reason });
  }, [cancelMutation]);

  return {
    services,
    summary: data.summary || {},
    loading: query.isLoading,
    error:
      actionError ||
      (query.error
        ? query.error?.response?.data?.error?.messageAr || query.error.message
        : ""),
    pendingId: mutation.isPending
      ? mutation.variables?.id
      : ackMutation.isPending
      ? ackMutation.variables?.id
      : cancelMutation.isPending
      ? cancelMutation.variables?.id
      : null,
    changeStatus,
    acknowledge,
    cancelService,
    refresh: query.refetch,
    meta: data.pageMeta || {}
  };
}

export { TABLE_SERVICE_ENDPOINTS };
