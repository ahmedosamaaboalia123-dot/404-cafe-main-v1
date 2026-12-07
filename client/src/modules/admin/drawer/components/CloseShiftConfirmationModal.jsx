import { useEffect, useState } from 'react';
import { AlertTriangle, Lock, ShieldAlert } from 'lucide-react';
import './CloseShiftConfirmationModal.css';

/**
 * CloseShiftConfirmationModal - 404 Coffee Light Mode Dual-Acknowledgment Modal
 * Enforces dual-acknowledgment confirmation before permanently closing cash drawer shift.
 * Supports Force Close for admin/supervisor to bypass blocking unsettled orders or occupied tables.
 */
export default function CloseShiftConfirmationModal({
  isOpen,
  onClose,
  onConfirm,
  shift,
  actualClosingBalance = '',
  isPending = false,
  error = '',
  hasBlockers = false,
  canForceClose = false
}) {
  const [balance, setBalance] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [forceClose, setForceClose] = useState(false);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (isOpen) {
      setAcknowledged(false);
      setForceClose(Boolean(hasBlockers && canForceClose));
      const initialBal =
        actualClosingBalance !== '' && actualClosingBalance != null
          ? String(actualClosingBalance)
          : shift?.expectedClosingBalance != null
            ? String(shift.expectedClosingBalance)
            : '0.00';
      setBalance(initialBal);
      setNotes('');
    }
    // Reset only when modal opens; do not reset on isPending/onClose/error re-renders
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isPending) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isPending, onClose]);

  if (!isOpen) return null;

  const handleConfirm = (overrideForce = null) => {
    if (acknowledged && !isPending) {
      const requestedForce = overrideForce !== null ? overrideForce : forceClose;
      const isForce = canForceClose ? Boolean(requestedForce) : false;
      const cleanBal = String(balance).replace(/[^\d.]/g, '').trim() || '0.00';
      onConfirm({
        actualClosingBalance: cleanBal,
        forceClose: isForce,
        closingNotes: notes.trim() || undefined,
        expectedVersion: shift?.version
      });
    }
  };

  return (
    <div
      className="close-shift-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="close-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isPending) onClose();
      }}
    >
      <div className="close-shift-modal-card">
        <header className="close-shift-modal-header">
          <div className="icon-wrap">
            <AlertTriangle size={22} />
          </div>
          <h2 id="close-modal-title">تأكيد إغلاق وردية الدرج نهائياً</h2>
        </header>

        <div className="close-shift-modal-body">
          <div className="close-shift-modal-meta">
            <span>رقم الوردية:</span>
            <strong>{shift?.shiftNo || '—'}</strong>
          </div>

          {/* Amount input box with editable count */}
          <div className="close-shift-modal-amount-box">
            <label htmlFor="modal-actual-balance-input" className="label">
              إجمالي النقدية الفعلية بالجرد (العد الفعلي):
            </label>
            <div className="amount-input-row">
              <input
                id="modal-actual-balance-input"
                type="text"
                inputMode="decimal"
                className="amount-input"
                value={balance}
                onChange={(e) => setBalance(e.target.value)}
                disabled={isPending}
                placeholder="0.00"
              />
              <span className="currency-unit">ج.م</span>
            </div>
          </div>

          {/* Critical Warning */}
          <div className="close-shift-modal-warning">
            ⚠️ <strong>تنبيه إداري حرج:</strong> إغلاق الوردية عملية نهائية وغير قابلة للتراجع.
            سيتم قفل حركة الدرج وتثبيت الفروق المحاسبية دفترياً فور التأكيد.
          </div>

          {/* Pre-close blockers / Force Close trigger */}
          {(hasBlockers || error) && (
            <div className="close-shift-modal-error-box">
              <div className="error-title">
                <ShieldAlert size={16} />
                <span>{error || 'توجد طاولات صالة مشغولة أو طلبات معلقة مسجلة على النظام'}</span>
              </div>
              {canForceClose ? (
                <>
                  <p className="error-desc">
                    يمكنك استخدام الإغلاق الإداري القسري (Force Close) لتجاوز المعلقات وإغلاق الوردية فوراً وتسوية القيود الدفترية.
                  </p>
                  <label className="force-close-toggle">
                    <input
                      type="checkbox"
                      checked={forceClose}
                      onChange={(e) => setForceClose(e.target.checked)}
                      disabled={isPending}
                    />
                    <span>تفعيل الإغلاق الإداري القسري (تجاوز المعلقات ومطابقة الدفاتر)</span>
                  </label>
                </>
              ) : (
                <p className="error-desc">
                  يرجى تسوية الطلبات أو الطاولات المعلقة أولاً، أو طلب تدخل المدير / المشرف لتنفيذ الإغلاق الإداري القسري.
                </p>
              )}
            </div>
          )}

          {/* Acknowledgment Checkbox */}
          <label className="close-shift-modal-checkbox-label">
            <input
              type="checkbox"
              id="confirm-drawer-close-check"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
              disabled={isPending}
            />
            <span>أقر بأنني قمت بحصر وجرد النقدية بالكامل ومسؤول عن صحة الأرقام المدخلة</span>
          </label>
        </div>

        <footer className="close-shift-modal-footer">
          <button
            type="button"
            className="btn-cancel"
            onClick={onClose}
            disabled={isPending}
          >
            تراجع وإلغاء
          </button>

          {canForceClose && (error || hasBlockers) && !forceClose ? (
            <button
              type="button"
              className="btn-force-confirm"
              onClick={() => handleConfirm(true)}
              disabled={!acknowledged || isPending}
            >
              <ShieldAlert size={15} style={{ verticalAlign: 'middle', marginLeft: '6px' }} />
              {isPending ? 'جاري الإغلاق...' : 'إغلاق إداري قسري فوراً'}
            </button>
          ) : (
            <button
              type="button"
              className="btn-confirm"
              onClick={() => handleConfirm()}
              disabled={!acknowledged || isPending}
            >
              <Lock size={15} style={{ verticalAlign: 'middle', marginLeft: '6px' }} />
              {isPending ? 'جاري الإغلاق...' : canForceClose && forceClose ? 'تأكيد الإغلاق الإداري' : 'تأكيد الإغلاق النهائي'}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
