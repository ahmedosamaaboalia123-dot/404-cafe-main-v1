import React from "react";
import {
  X,
  Bell,
  Check,
  Coffee,
  Droplets,
  Sparkles,
  Receipt,
  Utensils,
  ChevronLeft,
} from "lucide-react";
import { useTable } from "../context/TableContext";
import WaiterSuccessPopup from "./WaiterSuccessPopup";

export default function CallWaiterModal({ isOpen, onClose }) {
  const { tableNumber, triggerCallWaiter, activeServices = [], cancelGuestService } = useTable();
  const [pendingId, setPendingId] = React.useState(null);
  const [waterQty, setWaterQty] = React.useState(1);
  const [cancellingId, setCancellingId] = React.useState(null);
  const [error, setError] = React.useState(null);
  const [success, setSuccess] = React.useState(null);

  if (!isOpen) return null;

  const send = async (act) => {
    if (pendingId) return;
    setPendingId(act.id);
    setError(null);
    try {
      await triggerCallWaiter(act.title, {
        silent: true,
        type: act.type,
        ...(act.type === "WATER_REQUEST" ? { requestedQuantity: waterQty } : {}),
      });
      setSuccess(act.title);
    } catch (e) {
      setError(e?.response?.data?.error?.messageAr || e?.message || "تعذر إرسال الطلب، حاول مرة أخرى");
    } finally {
      setPendingId(null);
    }
  };

  const handleCancelService = async (srv) => {
    if (cancellingId) return;
    setCancellingId(srv.id);
    setError(null);
    try {
      await cancelGuestService(srv.id, srv.version ?? 0, "تم الإلغاء من الزائر");
    } catch (e) {
      setError(e?.response?.data?.error?.messageAr || e?.message || "تعذر إلغاء الطلب");
    } finally {
      setCancellingId(null);
    }
  };

  if (success) {
    return <WaiterSuccessPopup tableNumber={tableNumber} reason={success} onClose={() => { setSuccess(null); onClose(); }} />;
  }

  if (error) {
    return <WaiterSuccessPopup tone="error" message={error} onClose={() => setError(null)} />;
  }

  const waiterActions = [
    {
      id: "call",
      type: "CALL_WAITER",
      title: "طلب حضور الويتر إلى الطاولة",
      desc: "حضور الكابتن للمساعدة أو أخذ الطلب يدوياً",
      icon: Bell,
      badge: "عاجل",
    },
    {
      id: "water",
      type: "WATER_REQUEST",
      title: "طلب ماء إضافي / ثلج",
      desc: "إحضار مياه معدنية أو ثلج إضافي للطاولة",
      icon: Droplets,
      badge: "سريع",
    },
    {
      id: "clean",
      type: "CALL_WAITER",
      title: "تنظيف وتعقيم الطاولة",
      desc: "مسح الطاولة وترتيب المناديل والأكواب",
      icon: Sparkles,
      badge: "نظافة",
    },
    {
      id: "sugar_napkins",
      type: "CALL_WAITER",
      title: "طلب سكر / مناديل / شاليموه",
      desc: "سكر دايت، سكر أبيض، مناديل إضافية",
      icon: Coffee,
      badge: "ملحقات",
    },
    {
      id: "bill",
      type: "BILL_REQUEST",
      title: "طلب الحساب والفاتورة",
      desc: "إحضار الفاتورة مع ماكينة الدفع بالفيزا أو نقداً",
      icon: Receipt,
      badge: "دفع",
    },
  ];

  return (
    <div className="tbl-modal-backdrop" onClick={onClose}>
      <div className="tbl-modal-card" onClick={(e) => e.stopPropagation()}>
        {/* Modal Header */}
        <div className="tbl-modal-header">
          <div className="tbl-modal-title-row">
            <Bell size={20} className="text-coffee-gold" />
            <h3 className="tbl-modal-title">استدعاء الويتر • طاولة رقم {tableNumber}</h3>
          </div>
          <button
            type="button"
            className="tbl-modal-close-btn"
            onClick={onClose}
            aria-label="إغلاق النافذة"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="tbl-modal-body">
          <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--tbl-text-muted)" }}>
            اختر نوع الخدمة المطلوبة وسيصل إليك الكابتن المسؤول عن طاولة رقم {tableNumber} فوراً:
          </p>

          <div className="tbl-waiter-options-list">
            {waiterActions.map((act) => {
              const Icon = act.icon;
              return (
                <button
                  key={act.id}
                  type="button"
                  className="tbl-waiter-opt-btn"
                  disabled={Boolean(pendingId)}
                  onClick={() => send(act)}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <div
                      style={{
                        width: "36px",
                        height: "36px",
                        borderRadius: "10px",
                        background: "#FFF",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        border: "1px solid #E8DDCE",
                      }}
                    >
                      <Icon size={18} className="text-coffee-gold" />
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", textAlign: "right" }}>
                      <strong style={{ fontSize: "0.9rem", color: "var(--tbl-espresso-dark)" }}>
                        {pendingId === act.id ? "جاري الإرسال..." : act.title}
                      </strong>
                      <span style={{ fontSize: "0.75rem", color: "var(--tbl-text-muted)" }}>
                        {act.desc}
                      </span>
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    {act.type === "WATER_REQUEST" && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        style={{ display: "flex", alignItems: "center", gap: "4px", background: "#FAF6F0", border: "1px solid #E8DDCE", borderRadius: "6px", padding: "2px 4px" }}
                      >
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setWaterQty((q) => Math.max(1, q - 1)); }}
                          style={{ width: "22px", height: "22px", border: "none", background: "#FFF", borderRadius: "4px", fontWeight: 800, cursor: "pointer" }}
                        >
                          -
                        </button>
                        <span style={{ minWidth: "16px", textAlign: "center", fontSize: "0.78rem", fontWeight: 800 }}>{waterQty}</span>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setWaterQty((q) => Math.min(10, q + 1)); }}
                          style={{ width: "22px", height: "22px", border: "none", background: "#FFF", borderRadius: "4px", fontWeight: 800, cursor: "pointer" }}
                        >
                          +
                        </button>
                      </div>
                    )}
                    <span
                      style={{
                        fontSize: "0.72rem",
                        fontWeight: 800,
                        background: "#FFF8EE",
                        color: "var(--tbl-accent-amber)",
                        padding: "2px 6px",
                        borderRadius: "6px",
                      }}
                    >
                      {act.badge}
                    </span>
                    <ChevronLeft size={16} className="text-coffee-gold" />
                  </div>
                </button>
              );
            })}
          </div>

          {activeServices.length > 0 && (
            <div style={{ marginTop: "14px", borderTop: "1px solid #E8DDCE", paddingTop: "12px" }}>
              <div style={{ fontSize: "0.82rem", fontWeight: 800, color: "var(--tbl-espresso-dark)", marginBottom: "8px" }}>
                نداءاتي النشطة ({activeServices.length})
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                {activeServices.map((srv) => (
                  <div
                    key={srv.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "8px",
                      padding: "8px 10px",
                      borderRadius: "8px",
                      background: "#FAF6F0",
                      border: "1px solid #E8DDCE",
                    }}
                  >
                    <div style={{ fontSize: "0.8rem" }}>
                      <strong>{srv.details || srv.type}</strong>
                      {srv.requestedQuantity ? ` • الكمية: ${srv.requestedQuantity}` : ""}
                      {srv.repeatCount > 0 ? ` • مكرر ×${srv.repeatCount}` : ""}
                    </div>
                    <button
                      type="button"
                      disabled={cancellingId === srv.id}
                      onClick={() => handleCancelService(srv)}
                      style={{
                        padding: "4px 10px",
                        borderRadius: "6px",
                        border: "1px solid #DC2626",
                        background: "#FEF2F2",
                        color: "#B91C1C",
                        fontSize: "0.75rem",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      {cancellingId === srv.id ? "جاري..." : "إلغاء"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
