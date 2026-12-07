import React from 'react';
import { User, X } from 'lucide-react';
import './AuditActorFilter.css';

/**
 * AUD-F11: Filter component for selecting or searching by acting employee
 * Enforces 0px sharp industrial styling and quick-clear action.
 */
export default function AuditActorFilter({ value = '', onChange, placeholder = 'الموظف المسؤول (الاسم أو الكود)...' }) {
  const handleClear = () => {
    onChange('');
  };

  return (
    <div className="audit-actor-filter">
      <label className="audit-actor-filter__label">الموظف الفاعل</label>
      <div className="audit-actor-filter__input-wrap">
        <User size={15} className="audit-actor-filter__icon" aria-hidden="true" />
        <input
          type="text"
          className="audit-actor-filter__input"
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        {value && (
          <button
            type="button"
            className="audit-actor-filter__clear"
            onClick={handleClear}
            title="إلغاء التصفية"
            aria-label="مسح تصفية الموظف"
          >
            <X size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
