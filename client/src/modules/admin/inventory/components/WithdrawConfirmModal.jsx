import React from "react";
import { AlertCircle, AlertTriangle, ArrowRight, ShieldCheck } from "lucide-react";
import { convertForDisplay } from "../adapters/inventory.adapter";
import "./WithdrawConfirmModal.css";

export default function WithdrawConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  materialName,
  batchNumber,
  quantityLarge,
  largeUnitName,
  reason,
  isPending = false
}) {
  if (!isOpen) return null;

  return (
    <div
      className="withdraw-modal-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isPending) onClose();
      }}
    >
      <div className="withdraw-modal-card">
        <header className="withdraw-modal-header">
          <div className="icon-wrap">
            <AlertTriangle size={20} />
          </div>
          <h3>تأكيد سحب وإهلاك كمية من المخزون</h3>
        </header>

        <div className="withdraw-modal-body">
          <p className="withdraw-modal-warning">
            ⚠️ <strong>تنبيه مالي وإداري:</strong> هذه العملية نهائية وتؤدي إلى خصم مباشر من رصيد الدفعة وتسجيل تكلفة هدر في السجلات المحاسبية.
          </p>

          <div className="withdraw-modal-summary">
            <div className="summary-row">
              <span className="summary-label">المادة الخام:</span>
              <strong className="summary-val">{materialName || "—"}</strong>
            </div>
            <div className="summary-row">
              <span className="summary-label">رقم الدفعة:</span>
              <span className="summary-val" dir="ltr">#{batchNumber || "—"}</span>
            </div>
            <div className="summary-row">
              <span className="summary-label">الكمية المسحوبة:</span>
              <strong className="summary-val highlight">
                {quantityLarge} {largeUnitName || "وحدة"}
              </strong>
            </div>
            <div className="summary-row">
              <span className="summary-label">سبب السحب:</span>
              <span className="summary-val">{reason || "—"}</span>
            </div>
          </div>
        </div>

        <footer className="withdraw-modal-footer">
          <button
            type="button"
            className="btn-cancel"
            onClick={onClose}
            disabled={isPending}
          >
            تراجع وإلغاء
          </button>
          <button
            type="button"
            className="btn-confirm-withdraw"
            onClick={onConfirm}
            disabled={isPending}
          >
            {isPending ? "جاري الخصم..." : "تأكيد الخصم المالي"}
          </button>
        </footer>
      </div>
    </div>
  );
}
