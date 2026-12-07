import { useState } from "react";
import { Bookmark, X } from "lucide-react";

export default function TableReservationModal({
  isOpen,
  onClose,
  onConfirm,
  tableNumber,
  isPending
}) {
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [guestCount, setGuestCount] = useState(2);
  const [reservedAt, setReservedAt] = useState(new Date(Date.now() + 3600000).toISOString().slice(0, 16));
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!customerName || !customerPhone) {
      setError("اسم العميل ورقم الهاتف مطلوبان للحجز");
      return;
    }
    setError("");
    onConfirm({
      customerName,
      customerPhone,
      guestCount: Number(guestCount) || 2,
      reservedAt: new Date(reservedAt).toISOString(),
      notes
    });
  };

  return (
    <div className="table-modal-overlay" onClick={onClose}>
      <div className="table-modal" onClick={(e) => e.stopPropagation()} dir="rtl">
        <div className="table-modal__header">
          <h3>حجز طاولة {tableNumber}</h3>
          <button type="button" className="table-modal__close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="table-modal__body">
          <div className="table-modal__field">
            <label>اسم العميل:</label>
            <input
              type="text"
              placeholder="مثال: محمد سعيد"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              required
            />
          </div>

          <div className="table-modal__field">
            <label>رقم هاتف العميل:</label>
            <input
              type="tel"
              placeholder="01xxxxxxxxx"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              required
            />
          </div>

          <div className="table-modal__split-inputs">
            <div className="table-modal__field">
              <label>عدد الأفراد:</label>
              <input
                type="number"
                min="1"
                max="50"
                value={guestCount}
                onChange={(e) => setGuestCount(e.target.value)}
                required
              />
            </div>
            <div className="table-modal__field">
              <label>موعد الحضور:</label>
              <input
                type="datetime-local"
                value={reservedAt}
                onChange={(e) => setReservedAt(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="table-modal__field">
            <label>ملاحظات خاصة (اختياري):</label>
            <input
              type="text"
              placeholder="مثال: حفلة عيد ميلاد / طاولة هادئة"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          {error && <p className="table-modal__error">{error}</p>}

          <div className="table-modal__actions">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={isPending}>
              إلغاء
            </button>
            <button type="submit" className="btn-primary" disabled={isPending}>
              <Bookmark size={16} />
              {isPending ? "جاري الحفظ..." : "تأكيد الحجز"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
