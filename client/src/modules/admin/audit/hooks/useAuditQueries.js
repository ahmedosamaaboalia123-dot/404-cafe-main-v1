import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/api/queryKeys';
import { auditApi } from '../api/audit.api';
import { toAuditEvent, toAuditScreen, toEntityTimeline } from '../adapters/audit.adapter';

/**
 * AUD-D11: Fine-Grained Audit Query Keys Factory
 */
export const auditQueryKeys = {
  all: queryKeys.audit.all,
  screen: (params) => queryKeys.audit.list(params),
  orders: (params) => [...queryKeys.audit.all, 'orders', params ?? null],
  events: (params) => [...queryKeys.audit.all, 'events', params ?? null],
  detail: (id) => queryKeys.audit.detail(id),
  timeline: (entityType, entityId, params) => [
    ...queryKeys.audit.all,
    'timeline',
    String(entityType),
    String(entityId),
    params ?? null
  ]
};

/**
 * AUD-C15 & AUD-D11: Memory Leak-Free Audit Screen Query Hook
 * Integrates AbortSignal for immediate network cancellation on unmount or parameter changes.
 */
export function useAuditScreen(params) {
  const isOrdersTab = params?.tab === 'orders';
  const queryKey = isOrdersTab ? auditQueryKeys.orders(params) : auditQueryKeys.screen(params);

  return useQuery({
    queryKey,
    queryFn: async ({ signal }) => toAuditScreen(await auditApi.screen(params, { signal })),
    placeholderData: (previous) => previous,
    staleTime: 15_000,
    gcTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false
  });
}

/**
 * AUD-D06 & AUD-D11: Specialized Orders Tab Audit Query Hook
 */
export function useOrdersAudit(params) {
  return useAuditScreen({ ...params, tab: 'orders' });
}

export function useAuditEvent(id) {
  return useQuery({
    queryKey: auditQueryKeys.detail(id),
    queryFn: async ({ signal }) => toAuditEvent(await auditApi.details(id, { signal })),
    enabled: Boolean(id),
    staleTime: 60_000
  });
}

export function useEntityTimeline(entityType, entityId, params) {
  return useQuery({
    queryKey: auditQueryKeys.timeline(entityType, entityId, params),
    queryFn: async ({ signal }) => toEntityTimeline(await auditApi.timeline(entityType, entityId, params, { signal })),
    enabled: Boolean(entityType && entityId),
    staleTime: 15_000
  });
}
