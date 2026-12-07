import React from 'react';
import { Calendar } from 'lucide-react';
import './AuditDateFilter.css';

/**
 * AUD-F10: Rapid Date Range Filter with Africa/Cairo Protection
 * Sharp 0px Industrial ERP Aesthetic.
 */
export default function AuditDateFilter({ from, to, onChange, label = 'النطاق الزمني' }) {
  const handleFromChange = (e) => {
    const val = e.target.value;
    onChange({ from: val, to });
  };

  const handleToChange = (e) => {
    const val = e.target.value;
    onChange({ from, to: val });
  };

  const handleClear = () => {
    onChange({ from: '', to: '' });
  };

  const hasValue = Boolean(from || to);

  return (
    <div className="audit-date-filter" dir="rtl">
      <div className="audit-date-filter__header">
        <div className="audit-date-filter__title">
          <Calendar size={14} className="audit-date-filter__icon" />
          <span>{label}</span>
        </div>
        {hasValue && (
          <button
            type="button"
            className="audit-date-filter__clear-btn"
            onClick={handleClear}
            title="مسح التواريخ"
          >
            مسح
          </button>
        )}
      </div>

      <div className="audit-date-filter__inputs">
        <div className="audit-date-field">
          <label htmlFor="audit-filter-from" className="audit-date-label">من:</label>
          <input
            id="audit-filter-from"
            type="date"
            className="audit-date-input"
            value={from ? String(from).slice(0, 10) : ''}
            onChange={handleFromChange}
          />
        </div>

        <div className="audit-date-field">
          <label htmlFor="audit-filter-to" className="audit-date-label">إلى:</label>
          <input
            id="audit-filter-to"
            type="date"
            className="audit-date-input"
            value={to ? String(to).slice(0, 10) : ''}
            onChange={handleToChange}
            min={from ? String(from).slice(0, 10) : undefined}
          />
        </div>
      </div>
    </div>
  );
}
