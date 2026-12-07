/**
 * PAGE_KEYS - Central Hierarchical Page Keys Enum (HSB-S16)
 * Single Source of Truth for RBAC page guards, routing, and navigation menus.
 * Strictly frozen to prevent runtime mutation or divergent magic strings.
 */
export const PAGE_KEYS = Object.freeze({
  DASHBOARD: 'dashboard',
  SUPPLIERS: 'suppliers',
  INVENTORY: 'inventory',
  WARNINGS: 'warnings',
  PURCHASES: 'purchases',
  PURCHASE_RETURNS: 'purchase-returns',
  PRODUCTS: 'products',
  ORDERS: 'orders',
  TABLES: 'tables',
  TABLE_SERVICES: 'table-services',
  PREPARATION: 'preparation',
  CUSTOMERS: 'customers',
  DELEGATES: 'delegates',
  DRAWER: 'drawer',
  REPORTS: 'reports',
  AUDIT: 'audit',
  REVIEWS: 'reviews',
  EMPLOYEES: 'employees'
});

export const ALL_PAGE_KEYS = Object.freeze(Object.values(PAGE_KEYS));

export function isValidPageKey(key) {
  return typeof key === 'string' && ALL_PAGE_KEYS.includes(key);
}

export default PAGE_KEYS;
