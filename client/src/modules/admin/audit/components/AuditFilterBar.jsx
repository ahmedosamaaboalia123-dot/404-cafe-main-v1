import React from 'react';
import { Search, RotateCcw, Calendar, Filter, Download, User, Layers, X } from 'lucide-react';
import './AuditFilterBar.css';

export const AUDIT_SYSTEM_MODULES = [
  { value: '', label: 'كل الأقسام والموديولات' },
  { value: 'employees', label: 'الموظفون والصلاحيات والأجهزة' },
  { value: 'auth', label: 'تسجيل الدخول والأمان' },
  { value: 'drawer', label: 'الخزينة والدرج والورديات' },
  { value: 'suppliers', label: 'الموردون والمشتريات' },
  { value: 'inventory', label: 'المخزون والمواد الخام' },
  { value: 'products', label: 'المنتجات وقوائم الأسعار' },
  { value: 'orders', label: 'الطلبات ونقاط البيع' },
  { value: 'tables', label: 'الصالات وخدمات الطاولة' },
  { value: 'attendance', label: 'الحضور والانصراف' },
  { value: 'notifications', label: 'الإشعارات والتنبيهات' },
  { value: 'reports', label: 'التقارير المالية' }
];

const RESULT_OPTIONS = [
  { value: '', label: 'كافة النتائج' },
  { value: 'SUCCESS', label: 'ناجح (SUCCESS)' },
  { value: 'FAILED', label: 'فاشل (FAILED)' },
  { value: 'DENIED', label: 'مرفوض (DENIED)' }
];

const SEVERITY_OPTIONS = [
  { value: '', label: 'كافة المستويات' },
  { value: 'INFO', label: 'معلوماتي / عادي (INFO)' },
  { value: 'WARNING', label: 'تحذيري (WARNING)' },
  { value: 'CRITICAL', label: 'حرج وطارئ (CRITICAL)' }
];

/**
 * Format string to YYYY-MM-DDTHH:mm for datetime-local input
 */
function toInputDateTime(val) {
  if (!val) return '';
  if (typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(val)) return val;
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) {
      const pad = (n) => String(n).padStart(2, '0');
      const year = d.getFullYear();
      const month = pad(d.getMonth() + 1);
      const day = pad(d.getDate());
      const hours = pad(d.getHours());
      const minutes = pad(d.getMinutes());
      return `${year}-${month}-${day}T${hours}:${minutes}`;
    }
  }
  return '';
}

/**
 * Sovereign Two-Row ERP Filter Bar (ADR-08 Sharp 0px)
 * Row 1: Search, Module, Actor, Quick Date Presets
 * Row 2: Result, Severity, From Date, To Date, Actions (Apply, Reset, CSV)
 */
export default function AuditFilterBar({
  draft,
  onChange,
  onApply,
  onReset,
  onExportCsv,
  activeTab = 'events'
}) {
  const isOrders = activeTab === 'orders';

  // Quick Date Preset Handlers (Africa/Cairo relative)
  const setDatePreset = (preset) => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const formatDt = (d) =>
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);

    let from = '';
    let to = '';

    if (preset === 'today') {
      from = formatDt(startOfToday);
      to = formatDt(endOfToday);
    } else if (preset === 'yesterday') {
      const yesterdayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0);
      const yesterdayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 59);
      from = formatDt(yesterdayStart);
      to = formatDt(yesterdayEnd);
    } else if (preset === '7days') {
      const sevenDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7, 0, 0, 0);
      from = formatDt(sevenDaysAgo);
      to = formatDt(now);
    } else if (preset === 'month') {
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
      from = formatDt(startOfMonth);
      to = formatDt(now);
    }

    onChange({ ...draft, from, to });
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onApply();
    }
  };

  return (
    <div className="audit-filter-container" role="search" aria-label="أدوات تصفية وبحث السجل الرقابي" dir="rtl">
      {/* ===================== ROW 1 ===================== */}
      <div className="audit-filter-row audit-filter-row--top">
        {/* 1. Global Search */}
        <div className="audit-filter-cell audit-filter-cell--search">
          <label htmlFor="audit-filter-search" className="audit-filter-label">
            البحث العام (كلمة مفتاحية / رقم الحدث)
          </label>
          <div className="audit-input-wrap">
            <Search size={16} className="audit-input-icon" aria-hidden="true" />
            <input
              id="audit-filter-search"
              type="text"
              className="audit-filter-input"
              value={draft.search || ''}
              onChange={(e) => onChange({ ...draft, search: e.target.value })}
              onKeyDown={handleKeyDown}
              placeholder={isOrders ? 'بحث برقم الطلب، الطاولة، الكاشير...' : 'بحث باسم النشاط، الكود، السبب، الإجراء...'}
            />
            {draft.search && (
              <button
                type="button"
                className="audit-clear-btn"
                onClick={() => onChange({ ...draft, search: '' })}
                title="مسح حقل البحث"
                aria-label="مسح حقل البحث"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {/* 2. Module Select */}
        <div className="audit-filter-cell audit-filter-cell--module">
          <label htmlFor="audit-filter-module" className="audit-filter-label">
            القسم / الموديول
          </label>
          <div className="audit-input-wrap">
            <Layers size={16} className="audit-input-icon" aria-hidden="true" />
            <select
              id="audit-filter-module"
              className="audit-filter-select"
              value={isOrders ? 'orders' : (draft.module || '')}
              onChange={(e) => onChange({ ...draft, module: e.target.value })}
              disabled={isOrders}
            >
              {isOrders ? (
                <option value="orders">الطلبات ونقاط البيع (ORDERS)</option>
              ) : (
                AUDIT_SYSTEM_MODULES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {/* 3. Actor Search / Input */}
        <div className="audit-filter-cell audit-filter-cell--actor">
          <label htmlFor="audit-filter-actor" className="audit-filter-label">
            الموظف المسؤول (الاسم أو الكود)
          </label>
          <div className="audit-input-wrap">
            <User size={16} className="audit-input-icon" aria-hidden="true" />
            <input
              id="audit-filter-actor"
              type="text"
              className="audit-filter-input"
              value={draft.actorId || ''}
              onChange={(e) => onChange({ ...draft, actorId: e.target.value })}
              onKeyDown={handleKeyDown}
              placeholder="اسم الموظف أو الكود..."
            />
            {draft.actorId && (
              <button
                type="button"
                className="audit-clear-btn"
                onClick={() => onChange({ ...draft, actorId: '' })}
                title="مسح تصفية الموظف"
                aria-label="مسح تصفية الموظف"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {/* 4. Quick Date Presets */}
        <div className="audit-filter-cell audit-filter-cell--presets">
          <label className="audit-filter-label">
            نطاق زمني سريع
          </label>
          <div className="audit-filter-presets-group" role="group" aria-label="فترات زمنية سريعة">
            <button
              type="button"
              className="audit-preset-btn"
              onClick={() => setDatePreset('today')}
              title="تصفية أحداث اليوم"
            >
              اليوم
            </button>
            <button
              type="button"
              className="audit-preset-btn"
              onClick={() => setDatePreset('yesterday')}
              title="تصفية أحداث الأمس"
            >
              أمس
            </button>
            <button
              type="button"
              className="audit-preset-btn"
              onClick={() => setDatePreset('7days')}
              title="تصفية أحداث آخر 7 أيام"
            >
              7 أيام
            </button>
            <button
              type="button"
              className="audit-preset-btn"
              onClick={() => setDatePreset('month')}
              title="تصفية أحداث هذا الشهر"
            >
              الشهر
            </button>
          </div>
        </div>
      </div>

      {/* ===================== ROW 2 ===================== */}
      <div className="audit-filter-row audit-filter-row--bottom">
        {/* 5. Result Select */}
        <div className="audit-filter-cell audit-filter-cell--result">
          <label htmlFor="audit-filter-result" className="audit-filter-label">
            نتيجة العملية
          </label>
          <select
            id="audit-filter-result"
            className="audit-filter-select"
            value={draft.result || ''}
            onChange={(e) => onChange({ ...draft, result: e.target.value })}
          >
            {RESULT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* 6. Severity Select */}
        <div className="audit-filter-cell audit-filter-cell--severity">
          <label htmlFor="audit-filter-severity" className="audit-filter-label">
            مستوى الأهمية والخطورة
          </label>
          <select
            id="audit-filter-severity"
            className="audit-filter-select"
            value={draft.severity || ''}
            onChange={(e) => onChange({ ...draft, severity: e.target.value })}
          >
            {SEVERITY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* 7. From Date/Time Input */}
        <div className="audit-filter-cell audit-filter-cell--from">
          <label htmlFor="audit-filter-from" className="audit-filter-label">
            من تاريخ ووقت
          </label>
          <div className="audit-input-wrap">
            <Calendar size={15} className="audit-input-icon" aria-hidden="true" />
            <input
              id="audit-filter-from"
              type="datetime-local"
              className="audit-filter-input audit-datetime-input"
              value={toInputDateTime(draft.from)}
              onChange={(e) => onChange({ ...draft, from: e.target.value })}
            />
          </div>
        </div>

        {/* 8. To Date/Time Input */}
        <div className="audit-filter-cell audit-filter-cell--to">
          <label htmlFor="audit-filter-to" className="audit-filter-label">
            إلى تاريخ ووقت
          </label>
          <div className="audit-input-wrap">
            <Calendar size={15} className="audit-input-icon" aria-hidden="true" />
            <input
              id="audit-filter-to"
              type="datetime-local"
              className="audit-filter-input audit-datetime-input"
              value={toInputDateTime(draft.to)}
              onChange={(e) => onChange({ ...draft, to: e.target.value })}
              min={toInputDateTime(draft.from) || undefined}
            />
          </div>
        </div>

        {/* 9. Action Buttons */}
        <div className="audit-filter-cell audit-filter-cell--actions">
          <span className="audit-filter-label audit-filter-label--hidden" aria-hidden="true">
            &nbsp;
          </span>
          <div className="audit-filter-actions-group">
            <button
              type="button"
              onClick={onApply}
              className="audit-filter-btn audit-filter-btn--apply"
              title="تطبيق الفلاتر والبحث"
            >
              <Filter size={15} aria-hidden="true" />
              <span>تطبيق</span>
            </button>
            <button
              type="button"
              onClick={onReset}
              className="audit-filter-btn audit-filter-btn--reset"
              title="إعادة ضبط كافة الفلاتر"
            >
              <RotateCcw size={15} aria-hidden="true" />
              <span>مسح</span>
            </button>
            {onExportCsv && (
              <button
                type="button"
                onClick={onExportCsv}
                className="audit-filter-btn audit-filter-btn--export"
                title="تصدير السجل إلى ملف Excel / CSV"
              >
                <Download size={15} aria-hidden="true" />
                <span>تصدير CSV</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
