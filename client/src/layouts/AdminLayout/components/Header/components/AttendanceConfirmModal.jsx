import React from 'react';
import { createPortal } from 'react-dom';
import { LogIn, Clock3, AlertCircle, X } from 'lucide-react';
import { useEscapeKey } from '../../../hooks/useKeyboardShortcutStack';
import './AttendanceConfirmModal.css';

/**
 * Non-blocking ERP Attendance Confirmation Modal (ADR-08 Sharp 0px)
 * HSB-S17: Uses Escape Key Priority Stack for LIFO modal closure.
 * Replaces native window.confirm and window.alert with a sovereign accessible dialog.
 */
export default function AttendanceConfirmModal({
  isOpen = false,
  type = 'checkin', // 'checkin' | 'checkout' | 'alert'
  title,
  message,
  confirmLabel,
  cancelLabel = 'إلغاء',
  isPending = false,
  onConfirm,
  onClose
}) {
  // HSB-S17: Priority Escape key registration
  useEscapeKey(onClose, isOpen && !isPending);

  if (!isOpen) return null;

  const isAlertOnly = type === 'alert';
  const isCheckIn = type === 'checkin';
  const isCheckOut = type === 'checkout';

  const defaultTitle = isCheckIn
    ? 'تسجيل الحضور'
    : isCheckOut
    ? 'تسجيل الانصراف'
    : 'تنبيه النظام';

  const defaultMessage = isCheckIn
    ? 'هل أنت متأكد من رغبتك في تسجيل بدء حضورك في وردية العمل الحالية؟'
    : isCheckOut
    ? 'هل أنت متأكد من رغبتك في إنهاء الوردية وتسجيل الانصراف الآن؟'
    : 'يرجى الانتباه إلى الإجراء المطلوب.';

  const defaultConfirmLabel = isCheckIn
    ? 'تأكيد الحضور'
    : isCheckOut
    ? 'تأكيد الانصراف'
    : 'حسناً';

  const getHeaderIcon = () => {
    if (isCheckIn) return <LogIn size={18} className="text-emerald-500" />;
    if (isCheckOut) return <Clock3 size={18} className="text-amber-500" />;
    return <AlertCircle size={18} className="text-red-500" />;
  };

  const getConfirmBtnClass = () => {
    if (isCheckIn) return 'attendance-modal-btn--confirm-checkin';
    if (isCheckOut) return 'attendance-modal-btn--confirm-checkout';
    return 'attendance-modal-btn--alert';
  };

  return createPortal(
    <div
      className="attendance-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isPending) onClose();
      }}
    >
      <div
        className="attendance-modal-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="attendance-modal-title"
      >
        <div className={`attendance-modal-header is-${type}`}>
          <h2 id="attendance-modal-title" className="attendance-modal-title">
            {getHeaderIcon()}
            <span>{title || defaultTitle}</span>
          </h2>
          <button
            type="button"
            className="attendance-modal-close"
            onClick={onClose}
            disabled={isPending}
            title="إغلاق"
            aria-label="إغلاق النافذة"
          >
            <X size={16} />
          </button>
        </div>

        <div className="attendance-modal-body">
          <p>{message || defaultMessage}</p>
        </div>

        <div className="attendance-modal-footer">
          {!isAlertOnly && (
            <button
              type="button"
              className="attendance-modal-btn attendance-modal-btn--cancel"
              onClick={onClose}
              disabled={isPending}
            >
              {cancelLabel}
            </button>
          )}
          <button
            type="button"
            className={`attendance-modal-btn ${getConfirmBtnClass()}`}
            onClick={onConfirm}
            disabled={isPending}
            autoFocus
          >
            {isPending ? 'جاري التنفيذ...' : (confirmLabel || defaultConfirmLabel)}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
