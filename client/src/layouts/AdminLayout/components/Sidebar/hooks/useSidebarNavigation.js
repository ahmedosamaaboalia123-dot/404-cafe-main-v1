import { useEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";

import { useAuthStore } from "@/store/authStore";
import { isNavigationItemVisible } from "@/modules/auth/permissions/permission";
import { adminNavigation } from "@/modules/auth/permissions/adminNavigation";
import { getAdminSocket } from "@/services/realtime";

/**
 * useSidebarNavigation (HSB-S07 & HSB-D18 & HSB-S15)
 * Encapsulates navigation filtering, RBAC grouping, scroll-position management,
 * and real-time permission sync for the Sidebar.
 */
export function useSidebarNavigation({
  items = adminNavigation,
  isMobileOpen = false,
  onMobileClose
} = {}) {
  // HSB-D16: Zustand permissions shallow selector for stable array references
  const permissions = useAuthStore(useShallow((state) => state.permissions));
  const role = useAuthStore((state) => state.role);

  // HSB-D12: Isolate pathname from full location object to prevent searchParams query storms
  const { pathname } = useLocation();

  // HSB-D18: Reference to menu container for programmatic scroll-reset
  const menuRef = useRef(null);

  // HSB-C01 & HSB-F05 & HSB-F10: Single-pass O(N) grouping respecting source array order & centralized RBAC guard
  const orderedItems = useMemo(() => {
    const visibleItems = [];
    const sectionMap = new Map();
    const sourceItems = Array.isArray(items) && items.length > 0 ? items : adminNavigation;

    for (const item of sourceItems) {
      if (!isNavigationItemVisible(item, role, permissions)) {
        continue;
      }

      if (!item.section) {
        visibleItems.push(item);
      } else {
        if (!sectionMap.has(item.section)) {
          const sectionGroup = { section: item.section, items: [item] };
          sectionMap.set(item.section, sectionGroup);
          visibleItems.push(sectionGroup);
        } else {
          sectionMap.get(item.section).items.push(item);
        }
      }
    }

    return visibleItems;
  }, [items, permissions, role]);

  // HSB-D18: Reset mobile scroll position when drawer is opened or closed
  useEffect(() => {
    if (menuRef.current) {
      menuRef.current.scrollTop = 0;
    }
  }, [isMobileOpen]);

  // Auto-close mobile drawer when route changes
  useEffect(() => {
    onMobileClose?.();
  }, [pathname, onMobileClose]);

  // HSB-D04: Real-time permissions sync when changed on server
  useEffect(() => {
    const socket = getAdminSocket();
    if (!socket) return;

    const handlePermissionsUpdate = (data) => {
      const payload = data?.payload || data;
      if (payload?.permissions && Array.isArray(payload.permissions)) {
        const currentState = useAuthStore.getState();
        useAuthStore.getState().setAuth({
          ...currentState,
          permissions: payload.permissions
        });
      }
    };

    socket.on("user:permissions-updated", handlePermissionsUpdate);
    socket.on("employee.permissions-updated", handlePermissionsUpdate);

    return () => {
      socket.off("user:permissions-updated", handlePermissionsUpdate);
      socket.off("employee.permissions-updated", handlePermissionsUpdate);
    };
  }, []);

  return {
    orderedItems,
    menuRef,
    pathname
  };
}

export default useSidebarNavigation;
