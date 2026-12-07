import { memo } from "react";
import SidebarItem from "../SidebarItem";

/**
 * SidebarSection (HSB-S07)
 * Presentational component grouping related navigation links under a section title.
 */
function SidebarSection({ section, items = [] }) {
  if (!items || items.length === 0) return null;

  return (
    <div className="sidebar-section">
      {section && <div className="sidebar-section__title">{section}</div>}
      <div className="sidebar-section__items">
        {items.map((subItem) => (
          <SidebarItem key={subItem.id} item={subItem} />
        ))}
      </div>
    </div>
  );
}

export default memo(SidebarSection);
