import React, { memo } from "react";
import { PanelRightClose, PanelRightOpen } from "lucide-react";

/**
 * DesktopMenuButton - Symmetrical Desktop Sidebar Toggle Button (ADR-08 Sharp 0px, HSB-C14)
 * Provides consistent abstraction, ARIA labels, and micro-rotation animation.
 */
function DesktopMenuButton({ onClick = () => {}, isOpen = true }) {
  return (
    <button
      type="button"
      className="desktop-sidebar-toggle"
      onClick={onClick}
      aria-label={isOpen ? "تصغير القائمة الجانبية" : "توسيع القائمة الجانبية"}
      title={isOpen ? "تصغير القائمة" : "توسيع القائمة"}
      aria-expanded={isOpen}
    >
      {isOpen ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
    </button>
  );
}

export default memo(DesktopMenuButton);
