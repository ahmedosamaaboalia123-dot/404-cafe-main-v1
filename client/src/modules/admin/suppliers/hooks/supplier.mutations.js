import { useMutation, useQueryClient } from "@tanstack/react-query";
import { runTrackedOperation, operationIntent } from "@/api/idempotency";
import { queryKeys } from "@/api/queryKeys";
import { suppliersApi } from "../api/suppliers.api";

function useSupplierMutation(name, mutation, { supplierId, onSuccess } = {}) {
  const queryClient = useQueryClient(); 
  const result = useMutation({
    mutationFn: (variables) => runTrackedOperation(name, operationIntent(variables, supplierId), (key) => mutation(variables, key)),
    retry: false,
    onSuccess: async (data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.suppliers.all }),
        supplierId ? queryClient.invalidateQueries({ queryKey: queryKeys.suppliers.details() }) : Promise.resolve(),
        queryClient.invalidateQueries({ queryKey: queryKeys.drawer.screen }),
      ]);
      onSuccess?.(data, variables);
    },
  });
  return { ...result, resetAttempt() { result.reset(); } };
}

export const useCreateSupplier = (options) => useSupplierMutation("suppliers.create", (body, key) => suppliersApi.create(body, key), options);
export const useUpdateSupplier = (supplierId, options) => useSupplierMutation("supplier:update", (body, key) => suppliersApi.update(supplierId, body, key), { supplierId, ...options });
export const useArchiveSupplier = (supplierId, options) => useSupplierMutation("suppliers.archive", (body, key) => suppliersApi.archiveSupplier(supplierId, body, key), { supplierId, ...options });
export const useUnarchiveSupplier = (supplierId, options) => useSupplierMutation("suppliers.unarchive", (body, key) => suppliersApi.unarchiveSupplier(supplierId, body, key), { supplierId, ...options });
export const useDeleteSupplier = (supplierId, options) => useSupplierMutation("suppliers.delete", (body, key) => suppliersApi.deleteSupplier(supplierId, body, key), { supplierId, ...options });
export const useCreateSupplierEntry = (supplierId, options) => useSupplierMutation("suppliers.entry", (body, key) => suppliersApi.createEntry(supplierId, body, key), { supplierId, ...options });
export const useUpdateSupplierEntry = (supplierId, options) => useSupplierMutation("suppliers.update-entry", ({ entryId, ...body }, key) => suppliersApi.updateEntry(entryId, body, key), { supplierId, ...options });
export const useDeleteSupplierEntry = (supplierId, options) => useSupplierMutation("suppliers.delete-entry", ({ entryId, ...body }, key) => suppliersApi.deleteEntry(entryId, body, key), { supplierId, ...options });
