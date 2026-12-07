import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { connectAdmin, disconnectScope } from "@/realtime/socketManager";
import { preparationApi } from "../api/preparation.api";
import { kdsAudioEngine } from "../services/kds-audio.engine";
import { kdsConnectionWatchdog } from "../services/kds-watchdog";
import { kdsOfflineQueue } from "../services/kds-offline-queue";

export const PREPARATION_QUERY_KEY = ["preparation", "orders"];

async function executeOfflineKdsAction(entry) {
  if (entry.actionType === "MARK_ITEM_READY") {
    await preparationApi.markItemReady(entry.targetId, entry.body, entry.idempotencyKey);
  } else if (entry.actionType === "REVERT_ITEM_READY") {
    await preparationApi.revertItemReady(entry.targetId, entry.body, entry.idempotencyKey);
  } else if (entry.actionType === "MARK_WHOLE_READY") {
    await preparationApi.markWholeReady(entry.targetId, entry.body, entry.idempotencyKey);
  } else if (entry.actionType === "REVERT_WHOLE_READY") {
    await preparationApi.revertWholeReady(entry.targetId, entry.body, entry.idempotencyKey);
  }
}

/**
 * PRP-S12, PRP-F01 & PRP-F07:
 * Resilient KDS Screen Hook with Stale-While-Revalidate and Realtime Ticket Ingestion
 */
export function usePreparationScreen({
  group = "all",
  tab = "current",
  station = "all",
  page = 1,
  limit = 20,
  soundEnabled = true,
} = {}) {
  const queryClient = useQueryClient();
  const lastValidDataRef = useRef(null);
  const lastSequenceRef = useRef(0);
  const batchTimerRef = useRef(null);
  const [connectionStatus, setConnectionStatus] = useState("ONLINE");
  // PRP-D20: 60-second Frozen Cancellation Retention Buffer
  const [frozenCancelledTickets, setFrozenCancelledTickets] = useState([]);

  const dismissCancelledTicket = (orderId) => {
    setFrozenCancelledTickets((prev) => prev.filter((o) => o.id !== orderId));
  };

  useEffect(() => {
    if (frozenCancelledTickets.length === 0) return;
    const interval = setInterval(() => {
      const now = Date.now();
      setFrozenCancelledTickets((prev) =>
        prev.filter((ticket) => now - (ticket.cancelledAt || 0) < 60000)
      );
    }, 2000);
    return () => clearInterval(interval);
  }, [frozenCancelledTickets.length]);

  // Keep audio engine sound setting synced
  useEffect(() => {
    kdsAudioEngine.setSoundEnabled(soundEnabled);
  }, [soundEnabled]);

  // Monitor connection watchdog & handle reconnection delta sync (PRP-S14)
  useEffect(() => {
    let previousStatus = "ONLINE";
    const unsub = kdsConnectionWatchdog.subscribe((status) => {
      setConnectionStatus(status);
      if (previousStatus !== "ONLINE" && status === "ONLINE") {
        // Recovered connection: flush pending offline actions & perform delta recovery
        kdsOfflineQueue.flush(executeOfflineKdsAction).catch(() => null);
        preparationApi
          .getDeltaUpdates(lastSequenceRef.current)
          .catch(() => null)
          .finally(() => {
            queryClient.invalidateQueries({ queryKey: ["preparation"] });
          });
      }
      previousStatus = status;
    });
    kdsConnectionWatchdog.start({
      station,
      stationName: `محطة-${station}`,
      intervalMs: 45000,
    });
    return () => {
      unsub();
      kdsConnectionWatchdog.stop();
    };
  }, [queryClient, station]);

  // Query preparation orders
  const query = useQuery({
    queryKey: [...PREPARATION_QUERY_KEY, { group, tab, station, page, limit }],
    queryFn: async () => {
      const data = await preparationApi.getScreen({ group, tab, station, page, limit });
      lastValidDataRef.current = data;
      // Track highest sequence
      if (data?.meta?.maxSequence) {
        lastSequenceRef.current = Math.max(lastSequenceRef.current, data.meta.maxSequence);
      }
      return data;
    },
    staleTime: 5000,
    refetchInterval: 15000, // Poll fallback every 15s in case sockets disconnect
    refetchOnWindowFocus: true,
  });

  // Stale-While-Revalidate Resilience (PRP-S12)
  // Never clear cards if a network blip or temporary error happens
  const effectiveData = query.data || lastValidDataRef.current || { items: [], summary: { current: 0, ready: 0 } };
  const isStaleFallback = Boolean(query.isError && lastValidDataRef.current);

  // Realtime Socket Subscription (PRP-F01, PRP-S16 Micro-batching)
  useEffect(() => {
    const rooms = ["admin:preparation", "kds:all"];
    if (station && station !== "all") {
      rooms.push(`kds:${station}`);
      rooms.push(`admin:preparation:${station}`);
    }

    const connection = connectAdmin({
      scope: "kds-screen",
      rooms,
      onEvent: (event) => {
        // Track event sequence for delta synchronization (PRP-S14)
        const seq = event?.sequence || event?.eventSequence || 0;
        if (seq > lastSequenceRef.current) {
          lastSequenceRef.current = seq;
        }

        // Play chime on incoming order/item events (PRP-F07, PRP-F12, PRP-F13)
        const eventName = event?.eventName || event?.eventType || "";
        const isCancelled =
          eventName === "order.cancelled" ||
          eventName === "order.item_cancelled" ||
          event?.toStatus === "CANCELLED";

        if (isCancelled) {
          // PRP-F13: Cancel Buzzer Alarm
          kdsAudioEngine.playCancelBuzzer();
          // PRP-D20: Freeze ticket in cancellation buffer
          const targetOrderId = String(
            event.orderId || event.aggregateId || event.payload?.orderId || ""
          );
          const currentCards = effectiveData.items || [];
          const existingOrder = currentCards.find((o) => o.id === targetOrderId);
          if (existingOrder && !existingOrder.isFrozenCancelled) {
            const frozen = {
              ...existingOrder,
              isFrozenCancelled: true,
              cancellationReason:
                event.payload?.reason || event.reason || "تم الإلغاء فوراً لمنع هدر الخامات",
              cancelledAt: Date.now()
            };
            setFrozenCancelledTickets((prev) => [
              frozen,
              ...prev.filter((o) => o.id !== targetOrderId)
            ]);
          }
        } else if (event?.eventName === "order.items_appended" || event?.hasAppendedItems) {
          kdsAudioEngine.playAppendAlertChime();
        } else if (
          event?.eventName === "order.created" ||
          event?.eventName === "orders.order.created" ||
          event?.eventName === "order.confirmed" ||
          event?.aggregateType === "Order"
        ) {
          kdsAudioEngine.playNewTicketChime();
        }

        // PRP-S16: Micro-batch Debouncer (150ms) to maintain smooth 60 FPS
        if (batchTimerRef.current) {
          clearTimeout(batchTimerRef.current);
        }
        batchTimerRef.current = setTimeout(() => {
          queryClient.invalidateQueries({ queryKey: ["preparation"] });
          batchTimerRef.current = null;
        }, 150);
      },
    });

    return () => {
      if (batchTimerRef.current) {
        clearTimeout(batchTimerRef.current);
      }
      disconnectScope("kds-screen");
    };
  }, [queryClient, station]);

  return {
    ...query,
    data: effectiveData,
    items: effectiveData.items || [],
    summary: effectiveData.summary || { current: 0, ready: 0 },
    isStaleFallback,
    connectionStatus,
    frozenCancelledTickets,
    dismissCancelledTicket,
  };
}

export function useMarkPreparationItemReady() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ itemId, body = {}, idempotencyKey }) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        kdsOfflineQueue.enqueue({
          actionType: "MARK_ITEM_READY",
          targetId: itemId,
          body,
          idempotencyKey,
        });
        return { offlineQueued: true, itemId };
      }
      return preparationApi.markItemReady(itemId, body, idempotencyKey);
    },
    onMutate: async ({ itemId }) => {
      kdsAudioEngine.playReadyChime();
      await queryClient.cancelQueries({ queryKey: PREPARATION_QUERY_KEY });
      queryClient.setQueriesData({ queryKey: PREPARATION_QUERY_KEY }, (old) => {
        if (!old) return old;
        const updateCards = (cards) =>
          cards.map((card) => {
            if (!card.items?.some((it) => it.id === itemId)) return card;
            const updatedItems = card.items.map((it) =>
              it.id === itemId ? { ...it, status: "READY", preparedAt: new Date().toISOString() } : it
            );
            const readyCount = updatedItems.filter((it) => it.status === "READY").length;
            return {
              ...card,
              items: updatedItems,
              progress: { ...card.progress, ready: readyCount },
              status: readyCount === updatedItems.length ? "READY" : card.status,
            };
          });
        if (Array.isArray(old.items)) {
          return { ...old, items: updateCards(old.items) };
        }
        return old;
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["preparation"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });
}

export function useMarkPreparationWholeReady() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ orderId, body = {}, idempotencyKey }) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        kdsOfflineQueue.enqueue({
          actionType: "MARK_WHOLE_READY",
          targetId: orderId,
          body,
          idempotencyKey,
        });
        return { offlineQueued: true, orderId };
      }
      return preparationApi.markWholeReady(orderId, body, idempotencyKey);
    },
    onMutate: () => {
      kdsAudioEngine.playReadyChime();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["preparation"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });
}

/**
 * PRP-F04 & PRP-D15: Revert ready item back to preparing (Item Undo)
 */
export function useRevertPreparationItemReady() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ itemId, body = {}, idempotencyKey }) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        kdsOfflineQueue.enqueue({
          actionType: "REVERT_ITEM_READY",
          targetId: itemId,
          body,
          idempotencyKey,
        });
        return { offlineQueued: true, itemId };
      }
      return preparationApi.revertItemReady(itemId, body, idempotencyKey);
    },
    onMutate: async ({ itemId }) => {
      await queryClient.cancelQueries({ queryKey: PREPARATION_QUERY_KEY });
      queryClient.setQueriesData({ queryKey: PREPARATION_QUERY_KEY }, (old) => {
        if (!old) return old;
        const updateCards = (cards) =>
          cards.map((card) => {
            if (!card.items?.some((it) => it.id === itemId)) return card;
            const updatedItems = card.items.map((it) =>
              it.id === itemId ? { ...it, status: "PREPARING", preparedAt: null } : it
            );
            const readyCount = updatedItems.filter((it) => it.status === "READY").length;
            return {
              ...card,
              items: updatedItems,
              progress: { ...card.progress, ready: readyCount },
              status: "PREPARING",
            };
          });
        if (Array.isArray(old.items)) {
          return { ...old, items: updateCards(old.items) };
        }
        return old;
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["preparation"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });
}

/**
 * PRP-F08 & PRP-D15: Revert whole completed order back to preparing queue (Order Undo)
 */
export function useRevertPreparationWholeReady() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ orderId, body = {}, idempotencyKey }) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        kdsOfflineQueue.enqueue({
          actionType: "REVERT_WHOLE_READY",
          targetId: orderId,
          body,
          idempotencyKey,
        });
        return { offlineQueued: true, orderId };
      }
      return preparationApi.revertWholeReady(orderId, body, idempotencyKey);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["preparation"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
  });
}

/**
 * PRP-F11 & PRP-D16: Batch Item Aggregation Hook for Peak Service
 */
export function usePreparationBatchSummary(station = "all") {
  return useQuery({
    queryKey: ["preparation", "batch-summary", station],
    queryFn: () => preparationApi.getBatchSummary({ station }),
    staleTime: 5000,
    refetchInterval: 15000,
  });
}
