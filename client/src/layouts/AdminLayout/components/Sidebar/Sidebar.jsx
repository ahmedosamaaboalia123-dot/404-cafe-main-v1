import { memo } from "react";
import { Link, useLocation } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";
import SidebarLogo from "./components/SidebarLogo";
import SidebarNavTree from "./components/SidebarNavTree";
import useSidebarNavigation from "./hooks/useSidebarNavigation";
import { adminNavigation } from "@/modules/auth/permissions/adminNavigation";

import "./Sidebar.css";

/**
 * Sidebar (HSB-S07, HSB-D18, HSB-S15, HSB-D16, HSB-D04, HSB-C01)
 * Decoupled navigation shell orchestrator.
 * Delegates data and state management to useSidebarNavigation:
 * - HSB-C01: Single-pass O(N) grouping using new Map()
 * - HSB-D16: Stable permissions subscription with useShallow
 * - HSB-D04: Realtime permissions sync with socket.on("user:permissions-updated")
 * - HSB-D18: Programmatic mobile scroll reset
 * - HSB-S15: Inversion of Control (IoC) via items prop
 */
function Sidebar({
  isDesktopOpen = true,
  isMobileOpen = false,
  onMobileClose,
  items = adminNavigation
}) {
  // HSB-D12: Isolate pathname from full location object to prevent searchParams re-render storms
  const { pathname } = useLocation();

  const { orderedItems, menuRef } = useSidebarNavigation({
    items,
    isMobileOpen,
    onMobileClose
  });

  return (
    <aside
      className={`sidebar ${isDesktopOpen ? "" : "sidebar--collapsed"} ${isMobileOpen ? "sidebar--mobile-open" : ""}`}
      aria-label="القائمة الرئيسية"
    >
      {/* HSB-F11 & HSB-U05: Clickable seamless logo with 0px sharp corners */}
      <Link
        to="/admin/dashboard"
        className="sidebar__logo-link"
        aria-label="الرئيسية"
        title="الرئيسية"
      >
        <SidebarLogo />
      </Link>

      {/* HSB-S07 & HSB-D18: Pure navigation tree with programmatic scroll-reset */}
      <SidebarNavTree items={orderedItems} menuRef={menuRef} />
    </aside>
  );
}

export default memo(Sidebar);
