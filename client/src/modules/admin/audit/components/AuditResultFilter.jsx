import React from 'react';
import './AuditResultFilter.css';

const RESULT_OPTIONS = [
  { value: '', label: 'كافة النتائج', dotColor: '#8c7e74' },
  { value: 'SUCCESS', label: 'ناجح', dotColor: '#10b981' },
  { value: 'FAILED', label: 'فاشل', dotColor: '#ef4444' },
  { value: 'DENIED', label: 'مرفوض', dotColor: '#f59e0b' }
];

/**
 * AUD-F13: Audit Result Filter Component
 * Sharp 0px Industrial ERP Aesthetic with Color-Coded Status Dots.
 */
export default function AuditResultFilter({ value = '', onChange, mode = 'select' }) {
  if (mode === 'pills') {
    return (
      <div className="audit-result-pills" role="group" aria-label="تصفية حسب نتيجة الحدث" dir="rtl">
        {RESULT_OPTIONS.map((opt) => {
          const isSelected = (value || '') === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              className={`audit-result-pill ${isSelected ? 'audit-result-pill--active' : ''}`}
              onClick={() => onChange(opt.value)}
              aria-pressed={isSelected}
            >
              <span className="audit-result-dot" style={{ backgroundColor: opt.dotColor }} />
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="audit-result-select-wrap" dir="rtl">
      <select
        className="audit-result-select"
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        aria-label="تصفية نتيجة الحدث"
      >
        {RESULT_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}
