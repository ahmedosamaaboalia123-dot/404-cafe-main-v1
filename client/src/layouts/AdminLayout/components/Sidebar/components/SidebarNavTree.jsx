import { memo } from "react";
import SidebarItem from "../SidebarItem";
import SidebarSection from "./SidebarSection";

/**
 * SidebarNavTree (HSB-S07 & HSB-D18)
 * Presentational navigation tree rendering sections and individual links.
 */
function SidebarNavTree({ items = [], menuRef }) {
  return (
    <nav className="sidebar__menu" ref={menuRef} aria-label="شجرة الملاحة">
      {items.map((item) => {
        if (item.section && item.items) {
          return (
            <SidebarSection
              key={item.section}
              section={item.section}
              items={item.items}
            />
          );
        }
        return <SidebarItem key={item.id} item={item} />;
      })}
    </nav>
  );
}

export default memo(SidebarNavTree);
