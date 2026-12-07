import React, { useRef, useEffect } from 'react';
import { Search, X } from 'lucide-react';
import './AuditSearchInput.css';

/**
 * AUD-F14: Audit Search Input with Keyboard Shortcut & Instant Clear
 * Strict 0px sharp rectangular shape (ADR-08).
 * Pressing '/' focuses the input automatically.
 */
export default function AuditSearchInput({ value = '', onChange, placeholder = 'بحث سريع في السجل...' }) {
  const inputRef = useRef(null);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="audit-search-container">
      <Search className="audit-search-icon" size={16} aria-hidden="true" />
      <input
        ref={inputRef}
        type="text"
        className="audit-search-input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label="بحث في سجل الأحداث"
      />
      {value ? (
        <button
          type="button"
          className="audit-search-clear-btn"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
          aria-label="مسح البحث"
        >
          <X size={14} />
        </button>
      ) : (
        <span className="audit-search-kbd-hint" title="اضغط / للتركيز على البحث">
          /
        </span>
      )}
    </div>
  );
}
