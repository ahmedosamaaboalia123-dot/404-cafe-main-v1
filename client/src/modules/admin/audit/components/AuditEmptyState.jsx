import React from 'react';
import { SearchX, RotateCcw, ShieldCheck } from 'lucide-react';
import './AuditEmptyState.css';

/**
 * AUD-U19: Expressive Audit Empty State Component
 * Sharp 0px Industrial ERP Aesthetic with actionable Reset Trigger.
 */
export default function AuditEmptyState({
  title,
  description,
  onReset,
  hasActiveFilters = false,
  activeTab = 'events'
}) {
  const isOrders = activeTab === 'orders';
  const defaultTitle = hasActiveFilters
    ? 'لا توجد نتائج مطابقة لشروط البحث والفلاتر المحددة'
    : isOrders
      ? 'سجل الطلبات والمبيعات فارغ حالياً'
      : 'سجل الأحداث والعمليات الإدارية فارغ حالياً';

  const defaultDescription = hasActiveFilters
    ? 'يرجى مراجعة معايير التصفية المطبقة (نطاق التاريخ، اسم الفاعل، أو الكلمات المفتاحية) أو إعادة الضبط للعودة لكافة الحركات.'
    : 'لم يتم تدوين أي حركات أو عمليات في هذا القسم حتى الآن.';

  return (
    <div className="audit-empty-state" role="status" aria-live="polite" dir="rtl">
      <div className="audit-empty-icon-wrap">
        {hasActiveFilters ? (
          <SearchX className="audit-empty-icon" size={40} aria-hidden="true" />
        ) : (
          <ShieldCheck className="audit-empty-icon" size={40} aria-hidden="true" />
        )}
      </div>

      <h3 className="audit-empty-title">{title || defaultTitle}</h3>
      <p className="audit-empty-desc">{description || defaultDescription}</p>

      {hasActiveFilters && onReset && (
        <button
          type="button"
          className="audit-empty-reset-btn"
          onClick={onReset}
        >
          <RotateCcw size={14} aria-hidden="true" />
          <span>إعادة ضبط كافة الفلاتر</span>
        </button>
      )}
    </div>
  );
}
