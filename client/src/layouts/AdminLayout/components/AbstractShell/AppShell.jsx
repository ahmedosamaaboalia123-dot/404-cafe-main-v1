import React from "react";

/**
 * AppShell - Pluggable Abstract Shell Component (HSB-S10 & HSB-S13)
 * Provides clean architectural slots (HeaderSlot, SidebarSlot, BackdropSlot, ContentSlot, ToastPortalSlot)
 * enabling layout reusability across standard Admin ERP, Kiosk, KDS, and POS Fullscreen screens.
 */
export function AppShell({
  sidebar = null,
  header = null,
  backdrop = null,
  toastPortal = null,
  children,
  className = "",
  mode = "admin"
}) {
  return (
    <div className={`admin-layout app-shell app-shell--${mode} ${className}`.trim()}>
      {/* 1. Sidebar Slot */}
      {sidebar}

      {/* 2. Mobile Backdrop Slot */}
      {backdrop}

      {/* 3. Main Workspace Slot */}
      <div className="admin-main app-shell__main">
        {/* Header Slot */}
        {header}

        {/* Content Slot (HSB-C18: Accessible Main Landmark for Skip-Link) */}
        <main id="main-content" className="app-shell__content" tabIndex="-1">
          {children}
        </main>
      </div>

      {/* 4. Dedicated Toast Portal Slot (HSB-S13) */}
      {toastPortal || (
        <div
          id="admin-toast-portal"
          className="admin-toast-portal"
          aria-live="polite"
          aria-atomic="true"
        />
      )}
    </div>
  );
}

export default AppShell;
