import { PAGE_KEYS } from "./pageKeys.js";
import { deepFreeze } from "../../../shared/utils/deepFreeze.js";

/**
 * adminNavigation - Deeply Immutable Canonical Admin Navigation Matrix (HSB-C15)
 * Protected against runtime prototype pollution or accidental property modification.
 */
export const adminNavigation = deepFreeze([
  { id: "dashboard", pageKey: PAGE_KEYS.DASHBOARD, pageName: "الرئيسية", path: "/admin/dashboard", iconKey: "dashboard" },
  { id: "suppliers", pageKey: PAGE_KEYS.SUPPLIERS, pageName: "الموردون", path: "/admin/suppliers", iconKey: "suppliers" },
  { id: "inventory", pageKey: PAGE_KEYS.INVENTORY, pageName: "المواد الخام", path: "/admin/inventory", iconKey: "inventory" },
  { id: "warnings", pageKey: PAGE_KEYS.WARNINGS, pageName: "التحذيرات", path: "/admin/warnings", iconKey: "warnings" },
  { id: "purchases", pageKey: PAGE_KEYS.PURCHASES, pageName: "المشتريات", path: "/admin/purchases", iconKey: "purchases" },
  { id: "purchase-returns", pageKey: PAGE_KEYS.PURCHASE_RETURNS, pageName: "المرتجعات", path: "/admin/returns", iconKey: "purchase-returns" },
  { id: "products", pageKey: PAGE_KEYS.PRODUCTS, pageName: "المنتجات", path: "/admin/products", iconKey: "products" },
  { id: "orders-online", pageKey: PAGE_KEYS.ORDERS, pageName: "الأونلاين والتيك أواي", path: "/admin/orders/online", iconKey: "orders-online", section: "الطلبات" },
  { id: "orders-tables", pageKey: PAGE_KEYS.TABLES, pageName: "طلبات الطاولات", path: "/admin/orders/tables", iconKey: "orders-tables", section: "الطلبات" },
  { id: "table-services", pageKey: PAGE_KEYS.TABLE_SERVICES, pageName: "خدمات الطاولات", path: "/admin/orders/table-services", iconKey: "table-services", section: "الطلبات" },
  { id: "preparation", pageKey: PAGE_KEYS.PREPARATION, pageName: "التحضير", path: "/admin/orders/preparation", iconKey: "preparation", section: "الطلبات" },
  { id: "customers", pageKey: PAGE_KEYS.CUSTOMERS, pageName: "العملاء", path: "/admin/customers", iconKey: "customers" },
  { id: "delegates", pageKey: PAGE_KEYS.DELEGATES, pageName: "المناديب", path: "/admin/delegates", iconKey: "delegates" },
  { id: "drawer", pageKey: PAGE_KEYS.DRAWER, pageName: "الدرج", path: "/admin/drawer", iconKey: "drawer" },
  { id: "reports", pageKey: PAGE_KEYS.REPORTS, pageName: "التقارير المالية", path: "/admin/financial-reports", iconKey: "reports" },
  { id: "audit", pageKey: PAGE_KEYS.AUDIT, pageName: "سجل التدقيق", path: "/admin/audit", iconKey: "audit" },
  { id: "reviews", pageKey: PAGE_KEYS.REVIEWS, pageName: "التقييمات", path: "/admin/reviews", iconKey: "reviews" },
  { id: "employees", pageKey: PAGE_KEYS.EMPLOYEES, pageName: "الموظفون", path: "/admin/employees", iconKey: "employees", adminOnly: true },
]);
