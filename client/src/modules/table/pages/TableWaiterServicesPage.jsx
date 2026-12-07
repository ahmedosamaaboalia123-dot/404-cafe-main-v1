import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import TableWaiterServicesGrid from "../components/TableWaiterServicesGrid";
import WaiterSuccessPopup from "../components/WaiterSuccessPopup";
import { useTable } from "../context/TableContext";
import { createV1TableService } from "../services/tableGateway";
import { confirmationMessage } from "../constants/serviceTypes";
import "../styles/TableExperience.css";

export default function TableWaiterServicesPage() {
  const navigate = useNavigate();
  const { tableId } = useParams();
  const { showToast, tableToken, hasTableAccess, accessError, tableNumber, activeOrder, activeServices = [], cancelGuestService, refreshTableData } = useTable();
  const [pendingType, setPendingType] = useState("");
  const [waterQty, setWaterQty] = useState(1);
  const [cancellingId, setCancellingId] = useState("");
  const [notice, setNotice] = useState(null);
  const send = async (type, title) => {
    if (pendingType) return;
    setPendingType(type); setNotice(null);
    try {
      if (!hasTableAccess) throw new Error(accessError || "امسح رمز QR للطاولة أولًا");
      await createV1TableService({ type, details: title, ...(type === "WATER_REQUEST" ? { requestedQuantity: waterQty } : {}) }, tableToken);
      await refreshTableData?.();
      showToast(`تم إرسال: ${title}`);
      setNotice({ tone: "success", reason: title, message: confirmationMessage(type, tableNumber || tableId) });
    }
    catch (reason) {
      setNotice({ tone: "error", message: reason?.response?.data?.error?.messageAr || reason.message || "تعذر إرسال الطلب" });
    }
    finally { setPendingType(""); }
  };
  const handleCancelService = async (srv) => {
    if (cancellingId) return;
    setCancellingId(srv.id);
    try {
      await cancelGuestService(srv.id, srv.version ?? 0, "تم الإلغاء من الزائر");
    } catch (reason) {
      setNotice({ tone: "error", message: reason?.response?.data?.error?.messageAr || reason.message || "تعذر إلغاء الطلب" });
    } finally {
      setCancellingId("");
    }
  };
  return <div className="table-experience-page" dir="rtl"><header><button onClick={() => navigate(`/table/${tableId}`)}><ArrowRight/>الرئيسية</button><div><span>طاولة رقم {tableNumber || tableId}</span><strong>خدمات الجرسون</strong></div></header><main><div className="experience-hero"><span>خدمة أسرع</span><h1>ماذا تحتاج على الطاولة؟</h1><p>اختر الخدمة وسيصل طلبك للجرسون.</p></div><div className="water-qty-bar" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", padding: "10px 14px", marginBottom: "14px", borderRadius: "10px", background: "#fff", border: "1px solid #E8DDCE" }}><span style={{ fontSize: "0.9rem", fontWeight: 700 }}>عدد زجاجات المياه عند الطلب:</span><div style={{ display: "flex", alignItems: "center", gap: "8px" }}><button type="button" onClick={() => setWaterQty((q) => Math.max(1, q - 1))} style={{ width: "30px", height: "30px", borderRadius: "6px", border: "1px solid #D5C5B0", background: "#FAF6F0", fontWeight: 800 }}>-</button><strong style={{ minWidth: "24px", textAlign: "center" }}>{waterQty}</strong><button type="button" onClick={() => setWaterQty((q) => Math.min(10, q + 1))} style={{ width: "30px", height: "30px", borderRadius: "6px", border: "1px solid #D5C5B0", background: "#FAF6F0", fontWeight: 800 }}>+</button></div></div><TableWaiterServicesGrid pendingType={pendingType} onRequest={send} disabledTypes={activeOrder ? [] : ["BILL_REQUEST"]}/>{activeServices.length > 0 && <section style={{ marginTop: "18px", background: "#fff", borderRadius: "12px", padding: "14px", border: "1px solid #E8DDCE" }}><h2 style={{ margin: "0 0 10px", fontSize: "0.95rem", fontWeight: 800 }}>نداءاتي النشطة ({activeServices.length})</h2><div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>{activeServices.map((srv) => <div key={srv.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", padding: "10px", borderRadius: "8px", background: "#FAF6F0", border: "1px solid #EFE4D4" }}><div><strong style={{ display: "block", fontSize: "0.88rem" }}>{srv.details || srv.type}{srv.requestedQuantity ? ` (الكمية: ${srv.requestedQuantity})` : ""}</strong><span style={{ fontSize: "0.75rem", color: "#6F645B" }}>قيد المتابعة{srv.repeatCount > 0 ? ` • تنبيه مكرر ×${srv.repeatCount}` : ""}</span></div><button type="button" disabled={cancellingId === srv.id} onClick={() => handleCancelService(srv)} style={{ padding: "6px 12px", borderRadius: "6px", border: "1px solid #DC2626", background: "#FEF2F2", color: "#B91C1C", fontWeight: 700, fontSize: "0.8rem", cursor: "pointer" }}>{cancellingId === srv.id ? "جاري الإلغاء..." : "إلغاء"}</button></div>)}</div></section>}</main>{notice && <WaiterSuccessPopup tone={notice.tone} reason={notice.reason} message={notice.message} tableNumber={tableNumber || tableId} onClose={() => setNotice(null)} />}</div>;
}
