import { useMutation, useQueryClient } from "@tanstack/react-query";
import { runTrackedOperation, operationIntent } from "@/api/idempotency";
import { queryKeys } from "@/api/queryKeys";
import { purchasesApi } from "../api/purchases.api";


function usePurchaseMutation(name, mutation, { groupId, onSuccess } = {}) {
  const queryClient = useQueryClient();
  
  const result = useMutation({
    mutationFn: (variables) => runTrackedOperation(name, operationIntent(variables, groupId), (key) => mutation(variables, key)),
    retry: false,
    onSuccess: async (data, variables) => {
      // PUR-C14: Targeted query invalidations based on mutation type
      const invalidations = [
        queryClient.invalidateQueries({ queryKey: queryKeys.purchases.all }),
      ];
      if (groupId) {
        invalidations.push(queryClient.invalidateQueries({ queryKey: queryKeys.purchases.detail(groupId) }));
      }
      if (name.includes("register")) {
        invalidations.push(
          queryClient.invalidateQueries({ queryKey: queryKeys.materials.all }),
          queryClient.invalidateQueries({ queryKey: ["withdrawals"] }),
          queryClient.invalidateQueries({ queryKey: queryKeys.warnings.all }),
          queryClient.invalidateQueries({ queryKey: queryKeys.suppliers.all }),
          queryClient.invalidateQueries({ queryKey: ["drawer"] }),
          queryClient.invalidateQueries({ queryKey: ["reports"] }),
          queryClient.invalidateQueries({ queryKey: ["dashboard"] })
        );
      }
      await Promise.all(invalidations);
      onSuccess?.(data, variables);
    },
  });
  return { ...result, resetAttempt() { result.reset(); } };
}

export const useCreatePurchaseGroup = (options) =>
  usePurchaseMutation("purchases.create", (body, key) => purchasesApi.create(body, key), options);

export const useUpdatePurchaseGroup = (groupId, options) =>
  usePurchaseMutation("purchases.update", (body, key) => purchasesApi.update(groupId, body, key), { groupId, ...options });

export const useDeletePurchaseGroup = (groupId, options) =>
  usePurchaseMutation("purchases.delete", (body, key) => purchasesApi.remove(groupId, body, key), { groupId, ...options });

export const useSplitPurchaseGroup = (groupId, options) =>
  usePurchaseMutation("purchases.split", (body, key) => purchasesApi.splitBySupplier(groupId, body, key), { groupId, ...options });

export const useRegisterPurchaseItem = (groupId, options) =>
  usePurchaseMutation("purchases.register-item", (body, key) => {
    const { purchaseItemId, ...payload } = body;
    return purchasesApi.registerItem(purchaseItemId, payload, key);
  }, { groupId, ...options });

export const useRegisterManyPurchaseItems = (groupId, options) =>
  usePurchaseMutation("purchases.register-many", (body, key) => purchasesApi.registerMany(groupId, body, key), { groupId, ...options });
