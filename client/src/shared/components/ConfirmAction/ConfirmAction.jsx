import { useState } from "react";
import { createPortal } from "react-dom";
import "./ConfirmAction.css";

export default function ConfirmAction({
  children,
  title = "تأكيد الإجراء",
  message = "هل تريد المتابعة؟",
  confirmLabel = "تأكيد",
  cancelLabel = "إلغاء",
  requireReason = false,
  reasonLabel = "السبب",
  minReasonLength = 3,
  pending = false,
  disabled = false,
  danger = false,
  triggerClassName = "",
  style,
  onConfirm
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const reasonValid = !requireReason || reason.trim().length >= minReasonLength;

  const close = () => {
    if (!pending) {
      setOpen(false);
      setReason("");
      setErrorMessage("");
    }
  };

  const confirm = async () => {
    if (pending || !reasonValid) return;
    setErrorMessage("");
    try {
      await onConfirm?.(requireReason ? reason.trim() : undefined);
      setOpen(false);
      setReason("");
    } catch (err) {
      const msg = err?.response?.data?.error?.messageAr || err?.messageAr || err?.message || "حدث خطأ أثناء تنفيذ الإجراء";
      setErrorMessage(msg);
    }
  };

  const modalNode = open ? (
    <div
      className="confirm-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && close()}
    >
      <section
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-action-title"
      >
        <h2 id="confirm-action-title">{title}</h2>
        <p>{message}</p>
        {requireReason && (
          <label>
            {reasonLabel}
            <textarea
              autoFocus
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={pending}
            />
            <small>{reason.trim().length}/{minReasonLength} على الأقل</small>
          </label>
        )}
        {errorMessage && (
          <div
            role="alert"
            style={{
              background: "#fdecec",
              color: "#b71c1c",
              border: "1px solid #f8b4b4",
              padding: "10px 14px",
              fontSize: "12.5px",
              fontWeight: 600,
              borderRadius: "0px",
              textAlign: "right",
              lineHeight: "1.5",
              display: "flex",
              alignItems: "center",
              gap: "8px",
              whiteSpace: "normal"
            }}
          >
            <span style={{ fontSize: "15px", flexShrink: 0 }}>⚠️</span>
            <span>{errorMessage}</span>
          </div>
        )}
        <div className="confirm-dialog-actions">
          <button
            type="button"
            className={danger ? "is-danger" : "is-primary"}
            onClick={confirm}
            disabled={pending || !reasonValid}
          >
            {pending ? "جاري التنفيذ..." : confirmLabel}
          </button>
          <button type="button" className="is-cancel" onClick={close} disabled={pending}>
            {cancelLabel}
          </button>
        </div>
      </section>
    </div>
  ) : null;

  return (
    <>
      <button
        type="button"
        style={style}
        className={`${danger ? "confirm-trigger confirm-trigger--danger" : "confirm-trigger"}${triggerClassName ? ` ${triggerClassName}` : ""}`}
        disabled={disabled || pending}
        onClick={() => {
          setErrorMessage("");
          setOpen(true);
        }}
      >
        {children}
      </button>
      {modalNode && (typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode)}
    </>
  );
}
