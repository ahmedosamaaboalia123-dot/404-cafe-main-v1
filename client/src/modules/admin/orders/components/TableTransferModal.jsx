import { useState } from "react";
import { ArrowLeftRight, X } from "lucide-react";

export default function TableTransferModal({
  isOpen,
  onClose,
  onConfirm,
  currentTableNumber,
  availableTables,
  isPending
}) {
  const [targetTableId, setTargetTableId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!targetTableId) {
      setError("يرجى اختيار طاولة الوجهة الشاغرة");
      return;
    }
    setError("");
    onConfirm({ targetTableId, reason });
  };

  return (
    <div className="table-modal-overlay" onClick={onClose}>
      <div className="table-modal" onClick={(e) => e.stopPropagation()} dir="rtl">
        <div className="table-modal__header">
          <h3>نقل الجلسة من طاولة {currentTableNumber}</h3>
          <button type="button" className="table-modal__close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="table-modal__body">
          <div className="table-modal__field">
            <label>اختر طاولة الوجهة الشاغرة:</label>
            <select
              value={targetTableId}
              onChange={(e) => setTargetTableId(e.target.value)}
              required
            >
              <option value="">-- حدد طاولة جديدة --</option>
              {availableTables.map((t) => (
                <option key={t.id} value={t.id}>
                  طاولة {t.tableNumber} ({t.section === "TERRACE" ? "تراس" : t.section === "FAMILY" ? "عائلات" : t.section === "VIP" ? "VIP" : "صالة رئيسية"} - سعة {t.capacity} مقاعد)
                </option>
              ))}
            </select>
          </div>

          <div className="table-modal__field">
            <label>سبب النقل (اختياري):</label>
            <input
              type="text"
              placeholder="مثال: رغبة العميل في الانتقال للتراس"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          {error && <p className="table-modal__error">{error}</p>}

          <div className="table-modal__actions">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={isPending}>
              إلغاء
            </button>
            <button type="submit" className="btn-primary" disabled={isPending || !targetTableId}>
              <ArrowLeftRight size={16} />
              {isPending ? "جاري النقل..." : "تأكيد نقل الطاولة"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
