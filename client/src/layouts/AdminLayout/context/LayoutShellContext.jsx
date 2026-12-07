import { createContext } from "react";

/**
 * LayoutShellContext (HSB-S20)
 * Context providing the reactive UI Shell state to high-density ERP and POS screens.
 */
export const LayoutShellContext = createContext({
  isDesktopSidebarOpen: true,
  isMobileSidebarOpen: false,
  toggleDesktopSidebar: () => {},
  toggleMobileSidebar: () => {},
  closeMobileSidebar: () => {},
  breadcrumbTrail: [],
  headerTitleOverride: null,
  setHeaderTitleOverride: () => {}
});

LayoutShellContext.displayName = "LayoutShellContext";

export default LayoutShellContext;
