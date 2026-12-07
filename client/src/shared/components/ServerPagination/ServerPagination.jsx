import React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { readPageMeta } from "@/api/pagination";
import "./ServerPagination.css";

/**
 * EMP-U11: Accounting-grade Persistent Server Pagination
 * Never disappears when total is small, displays exact item index range,
 * and allows selecting page size (10 / 25 / 50 / 100).
 */
export default function ServerPagination({
  meta,
  onPageChange,
  onLimitChange,
  limitOptions = [10, 25, 50, 100],
  disabled = false,
  label = "عنصر",
}) {
  const pageMeta = readPageMeta(meta);
  const total = pageMeta.total ?? 0;
  if (total === 0) return null;

  const currentLimit = pageMeta.limit ?? 10;
  const currentPage = pageMeta.page ?? 1;
  const totalPages = Math.max(1, pageMeta.pages ?? 1);

  const startRow = (currentPage - 1) * currentLimit + 1;
  const endRow = Math.min(currentPage * currentLimit, total);

  return (
    <nav className="server-pagination erp-pagination-bar" aria-label="التنقل بين الصفحات" dir="rtl">
      <div className="pagination-info">
        <span>
          عرض <strong className="tabular-num">{startRow}</strong> -{" "}
          <strong className="tabular-num">{endRow}</strong> من{" "}
          <strong className="tabular-num">إجمالي {total} {label}</strong>{" "}
          <span className="pagination-page-hint">
            (صفحة {currentPage} من {totalPages})
          </span>
        </span>
      </div>

      <div className="pagination-controls">
        {onLimitChange && (
          <div className="pagination-limit-wrapper">
            <select
              className="erp-limit-select"
              value={currentLimit}
              disabled={disabled}
              onChange={(e) => onLimitChange(Number(e.target.value))}
              aria-label="سعة العرض لكل صفحة"
            >
              {limitOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt} لكل صفحة
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="pagination-buttons">
          <button
            type="button"
            className="erp-page-btn"
            aria-label="الصفحة السابقة"
            disabled={disabled || currentPage <= 1}
            onClick={() => onPageChange(currentPage - 1)}
          >
            <ChevronRight size={16} />
            <span>السابق</span>
          </button>

          <strong className="current-page-tag tabular-num" aria-current="page">
            {currentPage}
          </strong>

          <button
            type="button"
            className="erp-page-btn"
            aria-label="الصفحة التالية"
            disabled={disabled || currentPage >= totalPages}
            onClick={() => onPageChange(currentPage + 1)}
          >
            <span>التالي</span>
            <ChevronLeft size={16} />
          </button>
        </div>
      </div>
    </nav>
  );
}
