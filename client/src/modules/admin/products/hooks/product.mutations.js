import { useMutation, useQueryClient } from "@tanstack/react-query";
import { runTrackedOperation, operationIntent } from "@/api/idempotency";
import { queryKeys } from "@/api/queryKeys";
import { productsApi } from "../api/products.api";


function useProductMutation(name, mutation, { productId, onSuccess } = {}) {
  const queryClient = useQueryClient();
  
  const result = useMutation({
    mutationFn: (variables) => runTrackedOperation(name, operationIntent(variables, productId), (key) => mutation(variables, key)),
    retry: false,
    onSuccess: async (data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.products.all }),
        productId ? queryClient.invalidateQueries({ queryKey: queryKeys.products.detail(productId) }) : Promise.resolve(),
        queryClient.invalidateQueries({ queryKey: queryKeys.catalog }),
        queryClient.invalidateQueries({ queryKey: queryKeys.materials.all }),
      ]);
      onSuccess?.(data, variables);
    },
  });
  return { ...result, resetAttempt() { result.reset(); } };
}

export const useCreateCategory = (options) =>
  useProductMutation("products.category.create", (body, key) => productsApi.createCategory(body, key), options);

export const useUpdateCategory = (categoryId, options) =>
  useProductMutation("products.category.update", (body, key) => productsApi.updateCategory(categoryId, body, key), { productId: categoryId, ...options });

export const useCreateProduct = (options) =>
  useProductMutation("products.product.create", (body, key) => productsApi.create(body, key), options);

export const useUpdateProduct = (productId, options) =>
  useProductMutation("products.product.update", (body, key) => productsApi.update(productId, body, key), { productId, ...options });

export const useBulkUpdateProducts = (options) =>
  useProductMutation("products.bulk.update", (body, key) => productsApi.bulkUpdate(body, key), options);

export const useImportCatalog = (options) =>
  useProductMutation("products.catalog.import", (body, key) => productsApi.importCatalog(body, key), options);

export const useCreateProductType = (productId, options) =>
  useProductMutation("products.type.create", (body, key) => productsApi.createType(productId, body, key), { productId, ...options });

export const useUpdateProductType = (productId, options) =>
  useProductMutation("products.type.update", (body, key) => {
    const { typeId, ...payload } = body;
    return productsApi.updateType(productId, typeId, payload, key);
  }, { productId, ...options });

export const useDeleteProductType = (productId, options) =>
  useProductMutation("products.type.delete", (body, key) => {
    const { typeId } = body;
    return productsApi.deleteType(productId, typeId, key);
  }, { productId, ...options });

export const useCreateProductSize = (productId, options) =>
  useProductMutation("products.size.create", (body, key) => productsApi.createSize(productId, body, key), { productId, ...options });

export const useUpdateProductSize = (productId, options) =>
  useProductMutation("products.size.update", (body, key) => {
    const { sizeId, ...payload } = body;
    return productsApi.updateSize(sizeId, payload, key);
  }, { productId, ...options });

export const useDeleteProductSize = (productId, options) =>
  useProductMutation("products.size.delete", (body, key) => {
    const { sizeId } = body;
    return productsApi.deleteSize(sizeId, key);
  }, { productId, ...options });

export const useDeleteProduct = (productId, options) =>
  useProductMutation("products.product.delete", (body, key) => productsApi.deleteProduct(productId, key), { productId, ...options });

export const useCreateProductAddon = (productId, options) =>
  useProductMutation("products.addon.create", (body, key) => productsApi.createAddon(productId, body, key), { productId, ...options });

export const useCreateCentralAddon = (options) =>
  useProductMutation("products.central-addon.create", (body, key) => productsApi.createCentralAddon(body, key), options);

export const useUpdateProductAddon = (productId, options) =>
  useProductMutation("products.addon.update", (body, key) => {
    const { addonId, ...payload } = body;
    return productsApi.updateAddon(addonId, payload, key);
  }, { productId, ...options });

export const useDeleteProductAddon = (productId, options) =>
  useProductMutation("products.addon.delete", (body, key) => {
    const { addonId } = body;
    return productsApi.deleteAddon(addonId, key);
  }, { productId, ...options });

export const useToggleProductAvailability = (options) =>
  useProductMutation("products.product.toggle-availability", (body, key) => {
    const { productId, ...payload } = body;
    return productsApi.toggleAvailability(productId, payload, key);
  }, options);

export const useEmergencyMaterialSwap = (options) =>
  useProductMutation("products.recipe.emergency-swap", (body, key) => productsApi.emergencySwap(body, key), options);

export const useReplaceRecipe = (productId, options) =>
  useProductMutation("products.recipe.replace", (body, key) => {
    const { productSizeId, ...payload } = body;
    return productsApi.replaceRecipe(productSizeId, payload, key);
  }, { productId, ...options });
