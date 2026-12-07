import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, Receipt } from 'lucide-react';
import { formatCairoDateTime } from '@/shared/utils/dateTimeFormatter';
import './OrderInvoicePrint.css';

/**
 * AUD-F04: 80mm Thermal Receipt Slip Preview & Re-print Modal
 * Rendered via createPortal to isolate DOM and prevent modal clipping.
 * Strictly formatted for 80mm ESC/POS thermal printers.
 */
export default function OrderInvoicePrint({ orderSnapshot, onClose }) {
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

  const subtotal = financials.subtotal ?? orderSnapshot.subtotal ?? 0;
  const tax = financials.tax ?? orderSnapshot.tax ?? 0;
  const discount = financials.discount ?? orderSnapshot.discount ?? 0;
  const total = financials.total ?? orderSnapshot.total ?? 0;
  const paid = financials.paid ?? orderSnapshot.paid ?? total;
  const paymentMethod = financials.paymentMethod || orderSnapshot.paymentMethod || 'نقدي (CASH)';

  const handlePrint = () => {
    window.print();
  };

  return createPortal(
    <div
      className="receipt-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-preview-title"
    >
      <div className="receipt-modal-card" onClick={(e) => e.stopPropagation()} dir="rtl">
        {/* Modal Toolbar (hidden during print) */}
        <header className="receipt-modal-toolbar">
          <div className="receipt-modal-toolbar-title">
            <Receipt size={18} />
            <span id="receipt-preview-title">معاينة وإعادة طباعة إيصال الفاتورة الحرارية (80mm)</span>
          </div>
          <div className="receipt-modal-toolbar-actions">
            <button
              type="button"
              className="receipt-print-btn"
              onClick={handlePrint}
              autoFocus
            >
              <Printer size={16} />
              <span>طباعة الإيصال</span>
            </button>
            <button
              type="button"
              className="receipt-close-btn"
              onClick={onClose}
              aria-label="إغلاق"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {/* 80mm Thermal Receipt Content */}
        <div className="receipt-body-container">
          <article className="thermal-receipt" id="receipt-print-area">
            <div className="thermal-header">
              <h1 className="thermal-cafe-name">404 CAFÉ & COFFEE</h1>
              <p className="thermal-sub">سجل تجاري: 40404040 · بطاقة ضريبية: 404-00-4</p>
              <p className="thermal-sub">فرع التجمع الخامس · القاهرة</p>
              <div className="thermal-divider-dashed" />
              <h2 className="thermal-receipt-type">إيصال مبيعات (إعادة طباعة من السجل)</h2>
            </div>

            <div className="thermal-meta-grid tabular-nums">
              <div className="thermal-meta-row">
                <span>رقم الطلب:</span>
                <strong>#{orderSnapshot.orderNo || orderSnapshot.orderNumber || '—'}</strong>
              </div>
              <div className="thermal-meta-row">
                <span>التاريخ والوقت:</span>
                <span>{dateStr} {timeStr}</span>
              </div>
              {orderSnapshot.table?.name && (
                <div className="thermal-meta-row">
                  <span>الطاولة:</span>
                  <strong>{orderSnapshot.table.name}</strong>
                </div>
              )}
              {orderSnapshot.orderType && (
                <div className="thermal-meta-row">
                  <span>نوع الطلب:</span>
                  <span>{orderSnapshot.orderType === 'DINE_IN' ? 'صالة' : orderSnapshot.orderType === 'TAKEAWAY' ? 'سفري' : 'توصيل'}</span>
                </div>
              )}
              {orderSnapshot.cashier?.name && (
                <div className="thermal-meta-row">
                  <span>الكاشير:</span>
                  <span>{orderSnapshot.cashier.name}</span>
                </div>
              )}
            </div>

            <div className="thermal-divider-solid" />

            <table className="thermal-items-table">
              <thead>
                <tr>
                  <th className="thermal-th-name">الصنف</th>
                  <th className="thermal-th-qty">العدد</th>
                  <th className="thermal-th-price">السعر</th>
                  <th className="thermal-th-total">الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => (
                  <tr key={item.productId || idx}>
                    <td className="thermal-td-name">
                      {item.name}
                      {item.notes && <span className="thermal-item-sub">({item.notes})</span>}
                    </td>
                    <td className="thermal-td-qty tabular-nums">{item.quantity}</td>
                    <td className="thermal-td-price tabular-nums">{Number(item.unitPrice || 0).toFixed(2)}</td>
                    <td className="thermal-td-total tabular-nums font-bold">{Number(item.total || 0).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="thermal-divider-dashed" />

            <div className="thermal-totals-grid tabular-nums">
              <div className="thermal-totals-row">
                <span>المجموع الفرعي:</span>
                <span>{Number(subtotal).toFixed(2)} ج.م</span>
              </div>
              {tax > 0 && (
                <div className="thermal-totals-row">
                  <span>ضريبة القيمة المضافة:</span>
                  <span>{Number(tax).toFixed(2)} ج.م</span>
                </div>
              )}
              {discount > 0 && (
                <div className="thermal-totals-row">
                  <span>الخصم:</span>
                  <span>-{Number(discount).toFixed(2)} ج.م</span>
                </div>
              )}
              <div className="thermal-totals-row thermal-grand-total">
                <span>الإجمالي النهائي:</span>
                <strong>{Number(total).toFixed(2)} ج.م</strong>
              </div>
              <div className="thermal-totals-row">
                <span>المدفوع ({paymentMethod}):</span>
                <span>{Number(paid).toFixed(2)} ج.م</span>
              </div>
            </div>

            <div className="thermal-divider-solid" />

            <footer className="thermal-footer">
              <p className="thermal-thank-you">شكراً لزيارتكم ونرجو أن نراكم قريباً!</p>
              <p className="thermal-barcode-tag">*** 404 SYSTEM SECURE LEDGER ***</p>
            </footer>
          </article>
        </div>
      </div>
    </div>,
    document.body
  );
}
