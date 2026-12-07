import React from "react";
import "./ContentSkeletonLoader.css";

/**
 * ContentSkeletonLoader - Dedicated Granular Suspense Skeleton (HSB-S04)
 * Renders during code-split lazy chunk loading inside <Outlet />, ensuring that
 * the Admin Shell (Header, Sidebar, Navigation) never freezes or vanishes.
 */
export function ContentSkeletonLoader() {
  return (
    <div
      className="content-skeleton-loader"
      role="status"
      aria-label="جارٍ تحميل محتوى الصفحة..."
      aria-busy="true"
      dir="rtl"
    >
      {/* Header bar skeleton */}
      <div className="content-skeleton__topbar">
        <div className="content-skeleton__box content-skeleton__title-pill" />
        <div className="content-skeleton__box content-skeleton__action-btn" />
      </div>

      {/* Grid / Table content skeleton */}
      <div className="content-skeleton__table">
        <div className="content-skeleton__row content-skeleton__row--header">
          <div className="content-skeleton__cell content-skeleton__cell--sm" />
          <div className="content-skeleton__cell content-skeleton__cell--md" />
          <div className="content-skeleton__cell content-skeleton__cell--lg" />
          <div className="content-skeleton__cell content-skeleton__cell--sm" />
        </div>
        {[1, 2, 3, 4, 5].map((idx) => (
          <div key={idx} className="content-skeleton__row">
            <div className="content-skeleton__cell content-skeleton__cell--sm" />
            <div className="content-skeleton__cell content-skeleton__cell--md" />
            <div className="content-skeleton__cell content-skeleton__cell--lg" />
            <div className="content-skeleton__cell content-skeleton__cell--sm" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default ContentSkeletonLoader;
