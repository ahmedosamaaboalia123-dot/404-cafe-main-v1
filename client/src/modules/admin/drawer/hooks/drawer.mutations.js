import { useMutation, useQueryClient } from '@tanstack/react-query';
import { drawerApi } from '../api/drawer.api';

/**
 * useCommand - Mutation wrapper with unique per-attempt idempotency keys.
 * Generates a fresh key on every execution so retries with modified parameters (e.g., forceClose)
 * never collide or trigger IDEMPOTENCY_KEY_REUSED ("مفتاح العملية مستخدم لطلب مختلف").
 */
const useCommand = (name, fn) => {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (variables) => {
      const freshKey = `${name}:${globalThis.crypto?.randomUUID?.() || Date.now()}-${Math.random().toString(36).slice(2)}`;
      return fn(variables, freshKey);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['drawer'] });
    }
  });

  return {
    ...mutation,
    resetAttempt() {
      mutation.reset();
    }
  };
};

export const useOpenDrawer = () => useCommand('drawer:open', (b, k) => drawerApi.open(b, k));
export const useCashIn = () => useCommand('drawer:in', (v, k) => drawerApi.cashIn(v.shiftId, v.body, k));
export const useCashOut = () => useCommand('drawer:out', (v, k) => drawerApi.cashOut(v.shiftId, v.body, k));
export const useCloseDrawer = () => useCommand('drawer:close', (v, k) => drawerApi.close(v.shiftId, v.body, k));
