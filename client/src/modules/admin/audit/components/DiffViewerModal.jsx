import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, X, AlertCircle } from 'lucide-react';
import './DiffViewerModal.css';

const FIELD_ARABIC_NAMES = {
  name: 'الاسم',
  price: 'السعر',
  total: 'الإجمالي',
  subtotal: 'المجموع الفرعي',
  status: 'حالة السجل',
  quantity: 'الكمية',
  discount: 'قيمة الخصم',
  tax: 'الضريبة',
  paid: 'المبلغ المدفوع',
  notes: 'الملاحظات',
  role: 'الدور الوظيفي',
  permissions: 'الصلاحيات',
  phone: 'رقم الهاتف',
  email: 'البريد الإلكتروني',
  isActive: 'الحالة التشغيلية',
  reason: 'سبب التعديل',
  tableNumber: 'رقم الطاولة',
  orderType: 'نوع الطلب',
  items: 'قائمة الأصناف',
  financials: 'البيانات المالية',
  paymentMethod: 'طريقة الدفع',
  payments: 'حركات السداد',
  shiftId: 'معرف الوردية',
  branchId: 'معرف الفرع',
  openedAt: 'وقت الفتح',
  closedAt: 'وقت الإغلاق',
  startingCash: 'رصيد الافتتاح',
  actualCash: 'النقدية الفعلية',
  expectedCash: 'النقدية المتوقعة',
  difference: 'الفارق النقدي'
};

function formatValue(val) {
  if (val === null || val === undefined) return <span className="diff-null">فارغ (null)</span>;
  if (typeof val === 'boolean') return <span className="diff-bool">{val ? 'نعم (True)' : 'لا (False)'}</span>;
  if (Array.isArray(val)) {
    if (val.length === 0) return <span className="diff-null">قائمة فارغة []</span>;
    const allPrimitives = val.every((item) => typeof item !== 'object' || item === null);
    if (allPrimitives) {
      return (
        <ul className="diff-list-items">
          {val.map((item, idx) => (
            <li key={idx} className="diff-list-item">
              {String(item)}
            </li>
          ))}
        </ul>
      );
    }
    return <pre className="diff-json-val">{JSON.stringify(val, null, 2)}</pre>;
  }
  if (typeof val === 'object') {
    return <pre className="diff-json-val">{JSON.stringify(val, null, 2)}</pre>;
  }
  if (typeof val === 'number') {
    return <span className="tabular-nums font-bold">{val}</span>;
  }
  return String(val);
}

/**
 * AUD-F09: Visual Side-by-Side Diff Viewer Portal Modal
 * Strictly rendered into document.body to prevent layout clipping.
 */
export default function DiffViewerModal({ changes, title, onClose }) {
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!changes || typeof changes !== 'object') return null;

  const entries = Object.entries(changes);

  return createPortal(
    <div
      className="diff-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="diff-modal-title"
    >
      <div className="diff-modal-card" onClick={(e) => e.stopPropagation()} dir="rtl">
        <header className="diff-modal-header">
          <div className="diff-modal-title-wrap">
            <ArrowLeftRight className="diff-modal-icon" size={20} />
            <div>
              <h2 id="diff-modal-title" className="diff-modal-title">
                {title || 'مقارنة التغييرات المرئية (قبل / بعد)'}
              </h2>
              <p className="diff-modal-subtitle">عرض الفروقات بين القيم السابقة والقيم المعتمدة بعد التعديل</p>
            </div>
          </div>
          <button type="button" className="diff-modal-close-btn" onClick={onClose} aria-label="إغلاق النافذة">
            <X size={20} />
          </button>
        </header>

        <div className="diff-modal-body">
          {entries.length === 0 ? (
            <div className="diff-empty-state">
              <AlertCircle size={24} />
              <p>لا توجد حقول خضعت للتعديل في هذا الحدث.</p>
            </div>
          ) : (
            <div className="diff-entries-list">
              {entries.map(([key, change]) => {
                const label = FIELD_ARABIC_NAMES[key] || key;
                const beforeVal = change?.before !== undefined ? change.before : change?.old;
                const afterVal = change?.after !== undefined ? change.after : change?.new;

                return (
                  <div key={key} className="diff-entry-row">
                    <div className="diff-field-header">
                      <span className="diff-field-label">{label}</span>
                      <code className="diff-field-key">({key})</code>
                    </div>

                    <div className="diff-comparison-grid">
                      {/* Before (Previous) */}
                      <div className="diff-col diff-col--before">
                        <span className="diff-badge diff-badge--before">القيمة السابقة (قبل)</span>
                        <div className="diff-val-box diff-val-box--before">
                          {formatValue(beforeVal)}
                        </div>
                      </div>

                      {/* After (Current) */}
                      <div className="diff-col diff-col--after">
                        <span className="diff-badge diff-badge--after">القيمة الجديدة (بعد)</span>
                        <div className="diff-val-box diff-val-box--after">
                          {formatValue(afterVal)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <footer className="diff-modal-footer">
          <button type="button" className="diff-modal-btn" onClick={onClose}>
            إغلاق
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
}
