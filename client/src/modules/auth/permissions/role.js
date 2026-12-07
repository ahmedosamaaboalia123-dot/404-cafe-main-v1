/**
 * Whether a role is the system administrator.
 *
 * `name` is the only field the server sends in both the login and the bootstrap
 * response, so it is the reliable test. The level is deliberately ignored:
 * custom roles can use any level but must never gain administrator-only modules.
 *
 * Supports both role object ({ name: "Admin" }) and string value ("Admin").
 */
export function isAdminRole(role) {
  if (!role) return false;
  if (typeof role === "string") {
    return role === "Admin" || role.toLowerCase() === "admin";
  }
  return role.name === "Admin";
}

export { getRoleDisplayName, ROLE_LABELS_AR } from "../../../layouts/AdminLayout/components/Header/utils/roleLabels.js";

