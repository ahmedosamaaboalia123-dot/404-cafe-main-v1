import { memo } from "react";
import logo from "@/assets/images/new-logo.jpeg";

/**
 * SidebarLogo (HSB-S07 & HSB-U05 & HSB-F11)
 * Presentational component for the 0px sharp brand logo card.
 */
function SidebarLogo() {
  return (
    <div className="sidebar__logo">
      <img
        className="sidebar__logo__img"
        src={logo}
        alt="404 Café"
      />
    </div>
  );
}

export default memo(SidebarLogo);
