import {
  KNOWN_SUBROUTE_TITLES,
  ROUTE_METADATA_MAP,
  getRouteTitle
} from "../../utils/routeMetadata.js";

export { KNOWN_SUBROUTE_TITLES, ROUTE_METADATA_MAP, getRouteTitle };

/**
 * ROUTE_TITLES_MAP - Single Source of Truth (SSOT) Route Titles (HSB-C03)
 * Deterministically derived from canonical ROUTE_METADATA_MAP. Zero duplication.
 */
export const ROUTE_TITLES_MAP = Object.freeze(
  Object.entries(ROUTE_METADATA_MAP).reduce((acc, [path, meta]) => {
    if (meta?.pageName) {
      acc[path] = meta.pageName;
    }
    return acc;
  }, {})
);

/**
 * resolveHeaderTitle - Deterministic hierarchical title resolution (HSB-F06, HSB-C03)
 * Matches exact paths or longest parent route segment to prevent blank gaps on nested or parameter routes.
 */
export function resolveHeaderTitle(pathname, titlesMap = ROUTE_TITLES_MAP) {
  if (!pathname) return "";
  const cleanPath = pathname.endsWith("/") && pathname.length > 1 ? pathname.slice(0, -1) : pathname;

  if (titlesMap[cleanPath]) {
    return titlesMap[cleanPath];
  }

  // Hierarchical prefix matching for dynamic subroutes (e.g., /admin/suppliers/123 -> /admin/suppliers)
  const matchingPrefix = Object.keys(titlesMap)
    .filter((route) => route !== "/admin" && cleanPath.startsWith(route + "/"))
    .sort((a, b) => b.length - a.length)[0];

  if (matchingPrefix && titlesMap[matchingPrefix]) {
    return titlesMap[matchingPrefix];
  }

  return titlesMap[cleanPath] || "";
}
