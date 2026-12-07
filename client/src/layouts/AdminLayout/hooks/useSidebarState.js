import { useState, useCallback, useEffect } from "react";

const SIDEBAR_COLLAPSED_STORAGE_KEY = "admin_sidebar_collapsed";

/**
 * useSidebarState - Centralized sidebar layout state management (HSB-C02, HSB-F04, HSB-F08)
 * Manages desktop collapse persistence in localStorage and mobile drawer lifecycle with DOM scroll lock & Escape listener.
 */
export function useSidebarState() {
  const [isDesktopSidebarOpen, setIsDesktopSidebarOpen] = useState(() => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) !== "true";
      }
    } catch {
      // Graceful fallback if localStorage is blocked (Private browsing, QuotaExceeded)
    }
    return true;
  });

  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const toggleDesktopSidebar = useCallback(() => {
    setIsDesktopSidebarOpen((prev) => {
      const next = !prev;
      try {
        if (typeof window !== "undefined" && window.localStorage) {
          window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(!next));
        }
      } catch {
        // Graceful fallback
      }
      return next;
    });
  }, []);

  const openMobileSidebar = useCallback(() => {
    setIsMobileSidebarOpen(true);
  }, []);

  const closeMobileSidebar = useCallback(() => {
    setIsMobileSidebarOpen(false);
  }, []);

  const toggleMobileSidebar = useCallback(() => {
    setIsMobileSidebarOpen((prev) => !prev);
  }, []);

  // HSB-F08: Mobile scroll lock and keyboard Escape listener with cleanup
  useEffect(() => {
    if (typeof document === "undefined") return;

    if (isMobileSidebarOpen) {
      document.body.style.overflow = "hidden";

      const handleKeyDown = (event) => {
        if (event.key === "Escape") {
          setIsMobileSidebarOpen(false);
        }
      };

      window.addEventListener("keydown", handleKeyDown);
      return () => {
        document.body.style.overflow = "";
        window.removeEventListener("keydown", handleKeyDown);
      };
    } else {
      document.body.style.overflow = "";
    }
  }, [isMobileSidebarOpen]);

  // Safety net: ensure document scroll lock is removed on unmount
  useEffect(() => {
    return () => {
      if (typeof document !== "undefined") {
        document.body.style.overflow = "";
      }
    };
  }, []);

  return {
    isDesktopSidebarOpen,
    isMobileSidebarOpen,
    toggleDesktopSidebar,
    openMobileSidebar,
    closeMobileSidebar,
    toggleMobileSidebar,
  };
}

export default useSidebarState;
