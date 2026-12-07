import { ApiError } from '../../platform/http/api-error.js';
import { assertSupplierExists as baseAssertSupplierExists, listSupplierSummaries as baseListSupplierSummaries } from './supplier.public-service.js';
import { getSupplierSnapshot as baseGetSupplierSnapshot } from './supplier.service.js';

/**
 * SuppliersPort - Hexagonal Port for Supplier Domain interactions (ISSUE-39)
 * Used by external modules (Purchases, Inventory, Drawer, Returns) to interact with suppliers
 * without directly importing internal models or private services.
 */
export function getSuppliersPort(context = {}) {
  return context.suppliersPort ?? defaultSuppliersPort;
}

export const defaultSuppliersPort = Object.freeze({
  /**
   * Asserts that a supplier exists and returns it, or throws SUPPLIER_NOT_FOUND
   */
  async assertSupplierExists(supplierId, context = {}) {
    return baseAssertSupplierExists(supplierId, context);
  },

  /**
   * Retrieves an immutable snapshot of supplier public data (id, name, phone, city)
   */
  async getSupplierSnapshot(supplierId, context = {}) {
    return baseGetSupplierSnapshot(supplierId, context);
  },

  /**
   * Lists lightweight summaries of active suppliers for dropdowns/selects
   */
  async listSupplierSummaries(context = {}) {
    return baseListSupplierSummaries(context);
  }
});

export { defaultSuppliersPort as suppliersPort };
