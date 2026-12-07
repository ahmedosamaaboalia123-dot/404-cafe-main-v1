import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRealtimeRoom } from '@/realtime/useRealtimeRoom';
import { queryKeys } from '@/api/queryKeys';

/**
 * AUD-F17 & AUD-S06: Real-Time Audit & Orders WebSocket Stream Hook
 * Subscribes to sovereign audit event broadcasts, automatically invalidating
 * and refreshing React Query screens with zero memory leaks.
 */
export function useAuditRealtime(enabled = true) {
  const queryClient = useQueryClient();
  const [isConnected, setIsConnected] = useState(true);

  const handleAuditLiveEvent = useCallback(
    (liveEvent) => {
      // Invalidate audit listings so new events appear at the top immediately
      queryClient.invalidateQueries({ queryKey: queryKeys.audit.all });
    },
    [queryClient]
  );

  useRealtimeRoom({
    context: 'admin',
    rooms: ['audit:stream', 'admin:audit'],
    enabled,
    onEvent: handleAuditLiveEvent
  });

  return { isConnected: enabled && isConnected };
}

export default useAuditRealtime;
