import React, { memo } from "react";
import { Menu } from "lucide-react";

/**
 * MenuButton - Mobile Sidebar Toggle Button (ADR-08 Sharp 0px)
 */
function MenuButton({ onClick = () => {}, isOpen = false }) {
  return (
    <button
      type="button"
      className="menu-button"
      onClick={onClick}
      aria-label={isOpen ? "إغلاق القائمة الجانبية" : "فتح القائمة الجانبية"}
      title={isOpen ? "إغلاق القائمة" : "فتح القائمة"}
      aria-expanded={isOpen}
    >
      <Menu size={20} aria-hidden="true" />
    </button>
  );
}

export default memo(MenuButton);
