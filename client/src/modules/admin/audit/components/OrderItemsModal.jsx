import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Receipt, AlertCircle } from 'lucide-react';
import { formatCairoDateTime } from '@/shared/utils/dateTimeFormatter';
import './OrderItemsModal.css';

/**
 * AUD-F03: Order Items & Financial Details Modal
 * Strictly rendered into document.body via createPortal to prevent clipping or z-index traps.
 * Fully compliant with Industrial 0px sharp aesthetics and word-break safeguards.
 */
export default function OrderItemsModal({ orderSnapshot, onClose }) {
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!orderSnapshot) return null;

  const items = Array.isArray(orderSnapshot.items) ? orderSnapshot.items : [];
  const financials = orderSnapshot.financials || {};
  const { dateStr, timeStr } = formatCairoDateTime(orderSnapshot.openedAt || orderSnapshot.snapshotTakenAt);

  return createPortal(
    <div className="order-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="order-modal-title">
      <div className="order-modal-card" onClick={(e) => e.stopPropagation()} dir="rtl">
        {/* Header */}
        <header className="order-modal-header">
          <div className="order-modal-title-wrap">
            <Receipt className="order-modal-icon" size={20} aria-hidden="true" />
            <div>
              <h2 id="order-modal-title" className="order-modal-title">
                تفاصيل أصناف الطلب #{orderSnapshot.orderNo || '—'}
              </h2>
              <p className="order-modal-subtitle">
                {orderSnapshot.table?.name ? `طاولة: ${orderSnapshot.table.name} · ` : ''}
                {dateStr} {timeStr}
              </p>
            </div>
          </div>
          <button type="button" className="order-modal-close-btn" onClick={onClose} aria-label="إغلاق النافذة">
            <X size={20} />
          </button>
        </header>

        {/* Content Body */}
        <div className="order-modal-body">
          {items.length === 0 ? (
            <div className="order-modal-empty">
              <AlertCircle size={24} />
              <p>لا توجد أصناف مسجلة في لقطة هذا الطلب.</p>
            </div>
          ) : (
            <div className="order-modal-table-wrap">
              <table className="order-modal-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>اسم الصنف</th>
                    <th className="cell-num">الكمية</th>
                    <th className="cell-num">سعر الوحدة</th>
                    <th>الإضافات والملاحظات</th>
                    <th className="cell-num">الإجمالي</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, idx) => (
                    <tr key={item.productId || idx}>
                      <td className="tabular-nums">{idx + 1}</td>
                      <td className="order-item-name">
                        <strong>{item.name}</strong>
                      </td>
                      <td className="cell-num tabular-nums">{item.quantity}</td>
                      <td className="cell-num tabular-nums">{item.unitPrice?.toFixed(2)} ج.م</td>
                      <td className="order-item-notes">
                        {item.addons && item.addons.length > 0 && (
                          <span className="order-item-addons">
                            {item.addons.map((a) => a.name).join('، ')}
                          </span>
                        )}
                        {item.notes && <span className="order-item-note-text">{item.notes}</span>}
                        {!item.notes && (!item.addons || item.addons.length === 0) && '—'}
                      </td>
                      <td className="cell-num tabular-nums font-bold">{item.total?.toFixed(2)} ج.م</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Financials Breakdown */}
          <div className="order-modal-footer-grid">
            <div className="order-modal-meta-box">
              {orderSnapshot.cashier?.name && (
                <p>
                  <span>الكاشير المسؤول:</span> <strong>{orderSnapshot.cashier.name}</strong>
                </p>
              )}
              {orderSnapshot.customer?.name && (
                <p>
                  <span>العميل:</span> <strong>{orderSnapshot.customer.name}</strong>
                </p>
              )}
              {orderSnapshot.paymentMethod && (
                <p>
                  <span>طريقة الدفع:</span> <strong>{orderSnapshot.paymentMethod}</strong>
                </p>
              )}
            </div>

            <dl className="order-modal-financials">
              <div className="fin-row">
                <dt>المجموع الفرعي:</dt>
                <dd className="tabular-nums">{financials.subtotal?.toFixed(2) || '0.00'} ج.م</dd>
              </div>
              {financials.discount > 0 && (
                <div className="fin-row fin-row--discount">
                  <dt>الخصم:</dt>
                  <dd className="tabular-nums">-{financials.discount?.toFixed(2)} ج.م</dd>
                </div>
              )}
              {financials.tax > 0 && (
                <div className="fin-row">
                  <dt>ضريبة القيمة المضافة:</dt>
                  <dd className="tabular-nums">+{financials.tax?.toFixed(2)} ج.م</dd>
                </div>
              )}
              {financials.serviceFee > 0 && (
                <div className="fin-row">
                  <dt>خدمة الصالة:</dt>
                  <dd className="tabular-nums">+{financials.serviceFee?.toFixed(2)} ج.م</dd>
                </div>
              )}
              <div className="fin-row fin-row--total">
                <dt>الإجمالي النهائي:</dt>
                <dd className="tabular-nums">{financials.total?.toFixed(2) || '0.00'} ج.م</dd>
              </div>
            </dl>
          </div>
        </div>

        {/* Footer Actions */}
        <footer className="order-modal-footer">
          <button type="button" className="order-modal-action-btn" onClick={onClose}>
            إغلاق النافذة
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
}
