import { useEffect, useId, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { applyRealtimeEvent } from "./eventQueryMap";
import { connectAdmin, connectTable, connectTracking } from "./socketManager";

export function useRealtimeRoom({ context = "admin", scope, rooms = [], token, enabled = true, onEvent, onSnapshot, onResync }) {
  const queryClient = useQueryClient();
  const instanceScope = useId();
  const callbacks = useRef({ onEvent, onSnapshot, onResync });
  callbacks.current = { onEvent, onSnapshot, onResync };
  const roomKey = [...new Set(rooms)].sort().join("|");
  useEffect(() => {
    if (!enabled || !roomKey) return undefined;
    const options = {
      scope: scope ?? `${context}:${instanceScope}`, rooms: roomKey.split("|"), token, tableToken: token,
      onSnapshot: (snapshot) => callbacks.current.onSnapshot?.(snapshot),
      onEvent: (event) => { applyRealtimeEvent(event, queryClient); callbacks.current.onEvent?.(event); },
      onResync: () => { callbacks.current.onResync?.(); }
    };
    const connection = context === "tracking" ? connectTracking(options) : context === "table" ? connectTable(options) : connectAdmin(options);
    return () => connection.dispose();
  }, [context, enabled, instanceScope, queryClient, roomKey, scope, token]);
}
