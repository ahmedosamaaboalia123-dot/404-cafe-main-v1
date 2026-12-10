import { useMutation, useQueryClient } from "@tanstack/react-query";
import { runTrackedOperation, operationIntent } from "@/api/idempotency";
import { queryKeys } from "@/api/queryKeys";
import { returnsApi } from "../api/returns.api";


function useReturnMutation(name, mutation, { onSuccess } = {}) {
  const queryClient = useQueryClient();
  
  const result = useMutation({
    mutationFn: (variables) => runTrackedOperation(name, operationIntent(variables, undefined), (key) => mutation(variables, key)),
    retry: false,
    onSuccess: async (data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.returns.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.materials.all }),
        queryClient.invalidateQueries({ queryKey: ["withdrawals"] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.warnings.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.purchases.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.suppliers.all }),
        queryClient.invalidateQueries({ queryKey: ["drawer"] }),
        queryClient.invalidateQueries({ queryKey: ["reports"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      onSuccess?.(data, variables);
    },
  });
  return { ...result, resetAttempt() { result.reset(); } };
}

export const useCreatePurchaseReturn = (options) =>
  useReturnMutation("purchase-returns.create", (body, key) => returnsApi.create(body, key), options);

export const useVoidPurchaseReturn = (options) =>
  useReturnMutation("purchase-returns.void", ({ id, ...body }, key) => returnsApi.voidReturn(id, body, key), options);
