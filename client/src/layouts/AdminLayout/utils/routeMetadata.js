import { adminNavigation } from "../../../modules/auth/permissions/adminNavigation.js";
import { PAGE_KEYS } from "../../../modules/auth/permissions/pageKeys.js";
import { buildCanonicalAdminUrl } from "./urlBuilder.js";

/**
 * Known Subroute Titles (HSB-S03 & HSB-F06)
 * Explicit titles for secondary and nested admin screens.
 */
export const KNOWN_SUBROUTE_TITLES = Object.freeze({
  "/admin": "الرئيسية",
  "/admin/orders": "نظام إدارة المطعم",
  "/admin/orders/online": "الأونلاين والتيك أواي",
  "/admin/orders/takeaway": "طلبات التيك أواي",
  "/admin/orders/tables": "طلبات الطاولات",
  "/admin/orders/table-services": "خدمات الطاولات",
  "/admin/orders/history": "سجل الطلبات",
  "/admin/orders/preparation": "شاشة التحضير",
  "/admin/orders/cancellations": "طلبات إلغاء الأوردرات",
  "/admin/orders/table-proposals": "طلبات الطاولات الجديدة",
  "/admin/invoices": "فواتير الطلبات",
  "/admin/suppliers": "الموردون",
  "/admin/inventory": "المواد الخام",
  "/admin/warnings": "التحذيرات",
  "/admin/purchases": "المشتريات",
  "/admin/returns": "المرتجعات",
  "/admin/products": "المنتجات",
  "/admin/customers": "العملاء",
  "/admin/delegates": "المناديب",
  "/admin/drawer": "الدرج والورديات",
  "/admin/financial-reports": "التقارير المالية",
  "/admin/audit": "سجل التدقيق والرقابة",
  "/admin/reviews": "تقييمات العملاء",
  "/admin/employees": "إدارة الموظفين"
});

/**
 * Route Metadata Canonical Registry (HSB-S03)
 * Combines adminNavigation items and subroute titles under a single queryable map.
 */
export const ROUTE_METADATA_MAP = Object.freeze(
  adminNavigation.reduce(
    (acc, item) => {
      const canonicalPath = buildCanonicalAdminUrl(item.path);
      acc[canonicalPath] = {
        id: item.id,
        path: canonicalPath,
        pageKey: item.pageKey,
        pageName: item.pageName,
        iconKey: item.iconKey,
        section: item.section || null,
        adminOnly: Boolean(item.adminOnly)
      };
      return acc;
    },
    Object.entries(KNOWN_SUBROUTE_TITLES).reduce((acc, [path, title]) => {
      acc[path] = {
        id: path.replace(/^\/admin\/?/, '') || 'dashboard',
        path,
        pageName: title
      };
      return acc;
    }, {})
  )
);

/**
 * Resolves page title deterministically by matching exact path or closest parent segment.
 */
export function getRouteTitle(pathname) {
  if (!pathname) return "";
  const cleanPath = pathname.endsWith("/") && pathname.length > 1 ? pathname.slice(0, -1) : pathname;

  if (ROUTE_METADATA_MAP[cleanPath]?.pageName) {
    return ROUTE_METADATA_MAP[cleanPath].pageName;
  }

  // Hierarchical prefix matching for dynamic subroutes (e.g., /admin/suppliers/123 -> /admin/suppliers)
  const matchingPrefix = Object.keys(ROUTE_METADATA_MAP)
    .filter((route) => route !== "/admin" && cleanPath.startsWith(route + "/"))
    .sort((a, b) => b.length - a.length)[0];

  if (matchingPrefix && ROUTE_METADATA_MAP[matchingPrefix]?.pageName) {
    return ROUTE_METADATA_MAP[matchingPrefix].pageName;
  }

  return "";
}

export default ROUTE_METADATA_MAP;
