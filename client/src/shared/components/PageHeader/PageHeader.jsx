import React, { useEffect, useContext } from "react";
import { LayoutShellContext } from "@/layouts/AdminLayout/context/LayoutShellContext";
import "./PageHeader.css";

/**
 * PageHeader - Sovereign View Header with Deduplication & Context Synchronization
 * HSB-U09: Eliminates duplicate 130px vertical header waste by feeding Shell Header
 * HSB-C12: Direct LayoutShellContext integration with backward-compatible CustomEvent fallback
 */
function PageHeader({
  title,
  breadcrumbs = [],
  icon: Icon,
  tabs = [],
  activeTab,
  onTabChange,
  actions
}) {
  const { setHeaderTitleOverride } = useContext(LayoutShellContext) || {};

  useEffect(() => {
    if (title) {
      if (typeof setHeaderTitleOverride === "function") {
        setHeaderTitleOverride(title);
      }
      window.dispatchEvent(new CustomEvent("page-title", { detail: title }));
    }
    return () => {
      if (typeof setHeaderTitleOverride === "function") {
        setHeaderTitleOverride(null);
      }
      window.dispatchEvent(new CustomEvent("page-title", { detail: "" }));
    };
  }, [title, setHeaderTitleOverride]);

  // If page provides secondary tabs or actions, render compact bar without repeating the giant title
  if ((tabs && tabs.length > 0) || actions) {
    return (
      <section className="page-header page-header--tabs-only" dir="rtl">
        <div className="page-header__container">
          {tabs && tabs.length > 0 && (
            <div className="page-header__tabs" role="tablist">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  className={`page-header__tab-btn ${
                    activeTab === tab.id ? "page-header__tab-btn--active" : ""
                  }`}
                  onClick={() => onTabChange && onTabChange(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
          {actions && <div className="page-header__actions">{actions}</div>}
        </div>
      </section>
    );
  }

  // HSB-U09: Screen-reader and isolated test accessibility anchor (Zero duplicate visual height)
  return title ? (
    <span
      className="page-header__sr-only"
      style={{
        position: "absolute",
        width: 1,
        height: 1,
        overflow: "hidden",
        clip: "rect(0,0,0,0)",
        whiteSpace: "nowrap"
      }}
    >
      {title}
    </span>
  ) : null;
}

export default PageHeader;
