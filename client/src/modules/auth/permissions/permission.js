import { normalizePermissions } from "../adapters/auth.adapter.js";
import { isAdminRole } from "./role.js";
export { PAGE_KEYS, ALL_PAGE_KEYS, isValidPageKey } from "./pageKeys.js";

export function permissionKeys(permissions) {
  const result = new Set();
  for (const entry of normalizePermissions(permissions)) {
    if (!entry.visible) continue;
    result.add(entry.pageKey);
    entry.actions.forEach((action) => result.add(`${entry.pageKey}.${action}`));
  }
  return result;
}

export function can(permissions, permission) {
  if (!permission) return true;
  const keys = permissionKeys(permissions);
  return keys.has("*") || keys.has(permission);
}

export const canAny = (permissions, required = []) => required.some((permission) => can(permissions, permission));
export const canAll = (permissions, required = []) => required.every((permission) => can(permissions, permission));
export const canSeePage = (permissions, pageKey) => can(permissions, pageKey);

/**
 * isNavigationItemVisible - Defensive navigation item visibility guard (HSB-F10)
 * Safely evaluates item visibility against role and permissions, handling null/undefined safely.
 */
export function isNavigationItemVisible(item, role, permissions) {
  if (!item) return false;
  if (item.adminOnly) {
    return isAdminRole(role);
  }
  if (!item.pageKey) {
    return true;
  }
  return canSeePage(permissions, item.pageKey);
}
