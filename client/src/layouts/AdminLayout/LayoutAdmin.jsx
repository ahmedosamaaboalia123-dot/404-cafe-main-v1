import { Suspense, useMemo, useState, useEffect } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";

import Header from "./components/Header/Header";
import Sidebar from "./components/Sidebar/Sidebar";
import AppShell from "./components/AbstractShell/AppShell";
import useSidebarState from "./hooks/useSidebarState";
import useNavigationBreadcrumbs from "./hooks/useNavigationBreadcrumbs";
import { LayoutShellContext } from "./context/LayoutShellContext";
import ContentErrorBoundary from "./components/ErrorBoundary/ContentErrorBoundary";
import ContentSkeletonLoader from "./components/Suspense/ContentSkeletonLoader";
import { useEscapeKey } from "./hooks/useKeyboardShortcutStack";
import { initCrossTabSync } from "../../shared/utils/crossTabSync";
import { disconnectAdminSocket } from "../../services/realtime";
import { useAuthStore } from "../../store/authStore";
import { appConfig } from "../../app/config";
import PendingOperationsPanel from "./components/PendingOperationsPanel";

function LayoutAdmin() {
    const location = useLocation();
    const navigate = useNavigate();
    // HSB-C02 & HSB-F04 & HSB-F08: Encapsulated sidebar state with persistence & mobile guards
    const {
        isDesktopSidebarOpen,
        isMobileSidebarOpen,
        toggleDesktopSidebar,
        toggleMobileSidebar,
        closeMobileSidebar
    } = useSidebarState();

    // HSB-D02: Cross-tab session teardown & token sync listener (local teardown ONLY — never re-broadcast!)
    useEffect(() => {
        const unsubscribe = initCrossTabSync(() => {
            try { disconnectAdminSocket(); } catch {}
            useAuthStore.getState().clearAuth();
            navigate("/login", { replace: true });
        });
        const handleTokenSync = (event) => {
            if (event?.key === appConfig.tokenKey && event.newValue) {
                useAuthStore.getState().setAccessToken(event.newValue);
            }
        };
        window.addEventListener("storage", handleTokenSync);
        return () => {
            unsubscribe();
            window.removeEventListener("storage", handleTokenSync);
        };
    }, [navigate]);

    // HSB-S17: Escape Key Priority Stack for mobile drawer dismissal
    useEscapeKey(closeMobileSidebar, isMobileSidebarOpen);

    // HSB-S08: In-memory Navigation Audit Trail (Ring Buffer)
    const breadcrumbTrail = useNavigationBreadcrumbs();

    // HSB-C12: Context-driven page title override replacing loose CustomEvent
    const [headerTitleOverride, setHeaderTitleOverride] = useState(null);

    useEffect(() => {
        setHeaderTitleOverride(null);
    }, [location.pathname]);

    // HSB-S20: Memoized shell context payload for high-density ERP and POS screens
    const shellContextValue = useMemo(() => ({
        isDesktopSidebarOpen,
        isMobileSidebarOpen,
        toggleDesktopSidebar,
        toggleMobileSidebar,
        closeMobileSidebar,
        breadcrumbTrail,
        headerTitleOverride,
        setHeaderTitleOverride
    }), [
        isDesktopSidebarOpen,
        isMobileSidebarOpen,
        toggleDesktopSidebar,
        toggleMobileSidebar,
        closeMobileSidebar,
        breadcrumbTrail,
        headerTitleOverride
    ]);

    return (
        <LayoutShellContext.Provider value={shellContextValue}>
            {/* HSB-C18: Skip to Main Content Link for WCAG 2.1 Accessibility (Criterion 2.4.1) */}
            <a href="#main-content" className="admin-skip-to-content">
                الانتقال إلى المحتوى الرئيسي
            </a>
            <AppShell
                mode="admin"
                sidebar={(
                    <Sidebar
                        isDesktopOpen={isDesktopSidebarOpen}
                        isMobileOpen={isMobileSidebarOpen}
                        onMobileClose={closeMobileSidebar}
                    />
                )}
                backdrop={(
                    /* HSB-F20: Backdrop focus trap hardening with tabIndex & aria-hidden */
                    <button
                        type="button"
                        tabIndex={isMobileSidebarOpen ? 0 : -1}
                        aria-hidden={!isMobileSidebarOpen}
                        className={`admin-sidebar-backdrop ${isMobileSidebarOpen ? "is-visible" : ""}`}
                        onClick={closeMobileSidebar}
                        aria-label="إغلاق القائمة الجانبية"
                    />
                )}
                header={(
                    <Header
                        isDesktopSidebarOpen={isDesktopSidebarOpen}
                        onDesktopSidebarToggle={toggleDesktopSidebar}
                        isMobileSidebarOpen={isMobileSidebarOpen}
                        onMenuToggle={toggleMobileSidebar}
                    />
                )}
            >
                {/* HSB-S01 & HSB-S04 & Rule 3: Isolated Content Error Boundary and Dedicated Granular Suspense */}
                <PendingOperationsPanel />
                <ContentErrorBoundary key={location.pathname}>
                    <Suspense fallback={<ContentSkeletonLoader />}>
                        <Outlet />
                    </Suspense>
                </ContentErrorBoundary>
            </AppShell>
        </LayoutShellContext.Provider>
    );
}

export default LayoutAdmin;
