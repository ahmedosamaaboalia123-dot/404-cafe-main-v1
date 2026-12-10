import { useMutation, useQueryClient } from '@tanstack/react-query';
import { runTrackedOperation, operationIntent } from '@/api/idempotency';
import { drawerApi } from '../api/drawer.api';

// Stable operation slots preserve uncertain financial actions.
const useCommand = (name, fn) => {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (variables) => runTrackedOperation(name, operationIntent(variables), (key) => fn(variables, key)),
    retry: false,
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

export const useOpenDrawer = () => useCommand('drawer.open', (b, k) => drawerApi.open(b, k));
export const useCashIn = () => useCommand('drawer.cash-in', (v, k) => drawerApi.cashIn(v.shiftId, v.body, k));
export const useCashOut = () => useCommand('drawer.cash-out', (v, k) => drawerApi.cashOut(v.shiftId, v.body, k));
export const useCloseDrawer = () => useCommand('drawer.close', (v, k) => drawerApi.close(v.shiftId, v.body, k));
