import { useState, useMemo, useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowRight,
  Plus,
  ArrowLeftRight,
  Bookmark,
  Trash2,
  Users,
  CreditCard,
  Ban,
  Clock,
  Printer,
  Calendar,
  AlertTriangle,
  RotateCcw
} from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { ConfirmAction, Money, PrintDocument } from "@/shared/components";
import { ordersApi } from "../api/orders.api";
import TableSessionSheet from "../components/TableSessionSheet";
import TableCheckoutModal from "../components/TableCheckoutModal";
import TableTransferModal from "../components/TableTransferModal";
import TableReservationModal from "../components/TableReservationModal";
import { useTableDetails, useSessionDetails, useTablesBoard } from "../hooks/order.queries";
import {
  useCancelSession,
  useCloseSession,
  useTransferSession,
  useVoidTableOrderItem,
  useReserveTable,
  useReleaseReservation
} from "../hooks/order.mutations";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import "../styles/TableSummary.css";

const errorText = (e) =>
  e?.response?.data?.error?.messageAr ||
  e?.response?.data?.message ||
  e?.message ||
  "تعذر تنفيذ العملية";

const orderStatusText = {
  CONFIRMED: "جاري التحضير",
  PREPARING: "جاري التحضير",
  READY: "جاهز للتسليم",
  COMPLETED: "مكتمل ومسدد",
  CANCELLED: "ملغي"
};

const itemStatusText = {
  CONFIRMED: "جاري التحضير",
  PREPARING: "جاري التحضير",
  READY: "جاهز",
  CANCELLED: "ملغي"
};

export default function TableSummaryPage() {
  const { tableNumber: tableId } = useParams();
  const navigate = useNavigate();

  // Queries
  const tableQuery = useTableDetails(tableId);
  const sessionId = tableQuery.data?.session?.id;
  const sessionQuery = useSessionDetails(sessionId);
  const boardQuery = useTablesBoard();

  // Real-time synchronization on table events
  useRealtimeRoom({
    scope: "table:detail",
    rooms: ["admin:tables", "admin:orders"],
    enabled: true,
    onEvent: () => {
      tableQuery.refetch();
      if (sessionId) sessionQuery.refetch();
    }
  });

  // Mutations
  const close = useCloseSession();
  const cancel = useCancelSession();
  const transfer = useTransferSession();
  const voidItem = useVoidTableOrderItem();
  const reserve = useReserveTable();
  const releaseRes = useReleaseReservation();

  // Modals state
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [reserveOpen, setReserveOpen] = useState(false);
  const [voidingItemId, setVoidingItemId] = useState(null);
  const [error, setError] = useState("");

  const table = tableQuery.data?.table || {};
  const tableNo = table.tableNumber || "";
  const occupancy = tableQuery.data?.occupancy || "EMPTY";
  const session = tableQuery.data?.session || sessionQuery.data?.session;
  const order = tableQuery.data?.order || sessionQuery.data?.order;
  const rows = tableQuery.data?.items?.length ? tableQuery.data.items : (sessionQuery.data?.items || []);
  const isOccupied = occupancy === "OCCUPIED" && Boolean(session);
  const isReserved = occupancy === "RESERVED" || Boolean(table.isReserved);

  // Group items by round number (TBL-F07)
  const itemsByRound = useMemo(() => {
    const map = new Map();
    for (const item of rows) {
      const round = item.roundNumber || 1;
      if (!map.has(round)) map.set(round, []);
      map.get(round).push(item);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a - b);
  }, [rows]);

  // Available free tables for transfer
  const availableTables = useMemo(() => {
    return (boardQuery.data?.tables || []).filter(
      (t) => t.id !== tableId && t.occupancy === "EMPTY" && !t.outOfService
    );
  }, [boardQuery.data?.tables, tableId]);

  // Hotkey support
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        navigate("/admin/orders/tables");
      } else if (e.key === "F9" && isOccupied) {
        e.preventDefault();
        setCheckoutOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [navigate, isOccupied]);

  // Actions
  const handleCheckoutConfirm = async (paymentData) => {
    try {
      setError("");
      await close.mutateAsync({
        sessionId,
        body: {
          expectedVersion: session.version,
          ...(paymentData ? { payment: paymentData } : {})
        }
      });
      setCheckoutOpen(false);
      navigate("/admin/orders/tables");
    } catch (e) {
      close.resetAttempt?.();
      setError(errorText(e));
    }
  };

  const handleCancelSession = async (reason) => {
    try {
      setError("");
      await cancel.mutateAsync({
        sessionId,
        body: { reason, expectedVersion: session.version }
      });
      navigate("/admin/orders/tables");
    } catch (e) {
      setError(errorText(e));
    }
  };

  const handleTransferConfirm = async ({ targetTableId, reason }) => {
    try {
      setError("");
      await transfer.mutateAsync({
        sessionId,
        body: {
          targetTableId,
          expectedSessionVersion: session.version,
          reason
        }
      });
      setTransferOpen(false);
      navigate("/admin/orders/tables");
    } catch (e) {
      setError(errorText(e));
    }
  };

  const handleVoidItemConfirm = async (reason) => {
    if (!voidingItemId) return;
    try {
      setError("");
      await voidItem.mutateAsync({
        sessionId,
        body: {
          orderItemId: voidingItemId,
          reason,
          expectedSessionVersion: session.version,
          expectedOrderVersion: order?.version || 0
        }
      });
      setVoidingItemId(null);
      sessionQuery.refetch();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const handleReserveConfirm = async (reservationData) => {
    try {
      setError("");
      await reserve.mutateAsync({
        tableId,
        body: {
          ...reservationData,
          expectedVersion: table.version || 0
        }
      });
      setReserveOpen(false);
      tableQuery.refetch();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const handleReleaseReservation = async () => {
    try {
      setError("");
      await releaseRes.mutateAsync({
        tableId,
        body: { expectedVersion: table.version || 0 }
      });
      tableQuery.refetch();
    } catch (e) {
      setError(errorText(e));
    }
  };

  if (tableQuery.isLoading || (sessionId && sessionQuery.isLoading)) {
    return <p className="table-summary-state">جاري تحميل تفاصيل الطاولة والجلسة...</p>;
  }

  return (
    <div className="table-summary-page" dir="rtl">
      {/* Header Bar */}
      <div className="table-summary-header-row">
        <div className="table-summary-header-left">
          <button
            type="button"
            className="btn-back"
            onClick={() => navigate("/admin/orders/tables")}
            title="رجوع لشاشة الطاولات (Esc)"
          >
            <ArrowRight size={16} />
            رجوع للطاولات
          </button>
          <PageHeader
            title={`طاولة ${tableNo}`}
            breadcrumbs={["الطلبات", "الطاولات", `طاولة ${tableNo}`]}
          />
        </div>

        <div className="table-summary-badges">
          <span
            className={`table-badge-occupancy table-badge-occupancy--${occupancy.toLowerCase()}`}
          >
            {occupancy === "OCCUPIED"
              ? "مشغولة بجلسة"
              : occupancy === "RESERVED"
              ? "محجوزة"
              : occupancy === "OUT_OF_SERVICE"
              ? "معطلة"
              : "شاغرة ومتاحة"}
          </span>
          <span className="table-badge-section">
            {table.section === "TERRACE"
              ? "تراس خارجي"
              : table.section === "FAMILY"
              ? "قسم عائلات"
              : table.section === "VIP"
              ? "غرفة VIP"
              : "صالة رئيسية"}
          </span>
          <span className="table-badge-capacity">
            <Users size={13} /> سعة: {table.capacity || 4} مقاعد
          </span>
        </div>
      </div>

      {/* Customer Profile & Loyalty Ribbon (TBL-U12) */}
      {isOccupied && (order?.customerName || order?.customerPhone || session?.customerPhone) && (
        <div className="table-customer-ribbon">
          <div className="customer-ribbon-left">
            <span className="customer-ribbon-label">بيانات العميل:</span>
            <strong className="customer-ribbon-name">{order?.customerName || "عميل الصالة"}</strong>
            {(order?.customerPhone || session?.customerPhone) && (
              <span className="customer-ribbon-phone">
                ({order?.customerPhone || session?.customerPhone})
              </span>
            )}
          </div>
          <div className="customer-ribbon-loyalty">
            <span className="loyalty-badge-pill">★ حساب ولاء معتمد</span>
          </div>
        </div>
      )}

      {/* TBL-U17: Enhanced Styled Conflict/Error Alert with Auto Re-sync */}
      {error && (
        <div role="alert" className="table-summary-alert">
          <div className="table-summary-alert__body">
            <AlertTriangle size={18} className="alert-icon" />
            <div className="alert-text">
              <strong>
                {error.includes("قيد التنفيذ") || error.includes("PROCESSING")
                  ? "العملية جارية في الخلفية:"
                  : error.includes("تضارب") || error.includes("نسخة") || error.includes("CONFLICT")
                  ? "تنبيه تضارب في البيانات:"
                  : error.includes("درج") || error.includes("وردية")
                  ? "تنبيه تشغيلي (الدرج والوردية):"
                  : "تنبيه:"}
              </strong>
              <span>{error}</span>
            </div>
          </div>
          <button
            type="button"
            className="btn-alert-resync"
            onClick={() => {
              setError("");
              close.resetAttempt?.();
              cancel.resetAttempt?.();
              transfer.resetAttempt?.();
              tableQuery.refetch();
              if (sessionId) sessionQuery.refetch();
            }}
            title="إعادة مزامنة البيانات وتحديث الشاشة"
          >
            <RotateCcw size={14} />
            <span>تحديث ومزامنة فورية</span>
          </button>
        </div>
      )}

      {/* 2-Column Split View (TBL-UI02) */}
      <div className="table-split-view">
        {/* RIGHT COLUMN: Items ERP Table (65%) */}
        <div className="table-split-right">
          {isOccupied && order ? (
            <div className="table-items-card">
              <div className="table-items-card__head">
                <div className="table-items-card__title-box">
                  <h3>أصناف طلب الجلسة ({rows.length})</h3>
                  <span className="table-order-num">طلب #{order.orderNumber}</span>
                  <span
                    className={`table-order-status-badge table-order-status-badge--${order.status}`}
                  >
                    {orderStatusText[order.status] || order.status}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-add-items"
                  onClick={() => navigate(`/admin/orders/sales/table/${tableId}`)}
                >
                  <Plus size={16} />
                  إضافة طلب جديد (جولة جديدة)
                </button>
              </div>

              {/* ERP 38-40px high-density items table (ADR-10) */}
              <div className="table-erp-container">
                {itemsByRound.map(([roundNumber, roundItems]) => (
                  <div key={roundNumber} className="table-round-block">
                    <div className="table-round-header">
                      <Clock size={13} />
                      <span>الجولة رقم {roundNumber}</span>
                      <span className="table-round-count">({roundItems.length} صنف)</span>
                    </div>

                    <table className="table-erp-table">
                      <thead>
                        <tr>
                          <th style={{ width: "36px" }}>#</th>
                          <th>الصنف</th>
                          <th style={{ width: "90px" }}>الحجم</th>
                          <th style={{ width: "60px" }}>الكمية</th>
                          <th style={{ width: "85px" }}>سعر الوحدة</th>
                          <th style={{ width: "95px" }}>الإجمالي</th>
                          <th style={{ width: "100px" }}>الحالة</th>
                          <th style={{ width: "60px" }}>إلغاء</th>
                        </tr>
                      </thead>
                      <tbody>
                        {roundItems.map((item, idx) => (
                          <tr
                            key={item.id || idx}
                            className={item.status === "CANCELLED" ? "row-cancelled" : ""}
                          >
                            <td className="cell-num">{item.lineNo || idx + 1}</td>
                            <td>
                              <span className="item-name">{item.productName}</span>
                              {item.addonNames?.length > 0 && (
                                <span className="item-addons">
                                  + {item.addonNames.join("، ")}
                                </span>
                              )}
                              {item.notes && (
                                <span className="item-notes">ملاحظة: {item.notes}</span>
                              )}
                            </td>
                            <td>{item.sizeName || "—"}</td>
                            <td className="cell-num">×{item.quantity}</td>
                            <td className="cell-num">{item.unitSellingPrice || "0"} ج.م</td>
                            <td className="cell-num cell-subtotal">
                              {item.lineSubtotal || "0"} ج.م
                            </td>
                            <td>
                              <span className={`item-badge item-badge--${item.status}`}>
                                {itemStatusText[item.status] || item.status}
                              </span>
                            </td>
                            <td>
                              {item.status !== "CANCELLED" && (
                                <button
                                  type="button"
                                  className="btn-void-row"
                                  onClick={() => setVoidingItemId(item.id)}
                                  title="إلغاء هذا الصنف من الطلب"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            </div>
          ) : isReserved ? (
            <div className="table-empty-pane table-reserved-pane">
              <Bookmark size={36} className="text-purple" />
              <h3>هذه الطاولة محجوزة مسبقاً</h3>
              <p>
                العميل: <strong>{table.reservationDetails?.customerName}</strong> — الهاتف:{" "}
                <strong>{table.reservationDetails?.customerPhone}</strong>
              </p>
              <p>
                موعد الحضور:{" "}
                {table.reservationDetails?.reservedAt
                  ? new Date(table.reservationDetails.reservedAt).toLocaleString("ar-EG")
                  : "غير محدد"}{" "}
                • عدد الضيوف: {table.reservationDetails?.guestCount || 2} أفراد
              </p>
              {table.reservationDetails?.notes && (
                <p className="res-notes">ملاحظات: {table.reservationDetails.notes}</p>
              )}

              <div className="table-reserved-actions">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => navigate(`/admin/orders/sales/table/${tableId}`)}
                >
                  <Plus size={16} />
                  فتح الطاولة وبدء الجلسة للعميل
                </button>
                <button
                  type="button"
                  className="btn-danger-outline"
                  onClick={handleReleaseReservation}
                  disabled={releaseRes.isPending}
                >
                  <Ban size={16} />
                  إلغاء حجز الطاولة
                </button>
              </div>
            </div>
          ) : (
            <div className="table-empty-pane">
              <Users size={40} className="text-muted" />
              <h3>الطاولة شاغرة حالياً ولا توجد جلسة نشطة</h3>
              <p>يمكنك فتح جلسة فورية للعميل وبدء تسجيل الطلب، أو تسجيل حجز مسبق للطاولة.</p>

              <div className="table-empty-actions">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => navigate(`/admin/orders/sales/table/${tableId}`)}
                >
                  <Plus size={16} />
                  بدء طلب وفتح جلسة صالة
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setReserveOpen(true)}
                >
                  <Calendar size={16} />
                  تسجيل حجز للطاولة
                </button>
              </div>
            </div>
          )}
        </div>

        {/* LEFT COLUMN: Financial Summary & Quick POS Actions (35%) */}
        <div className="table-split-left">
          <div className="table-summary-card">
            <div className="table-summary-card__header">
              <h4>ملخص الحساب والجلسة</h4>
              {session?.sessionNumber && (
                <span className="session-tag">{session.sessionNumber}</span>
              )}
            </div>

            {session && (
              <div className="table-session-meta">
                <div className="meta-row">
                  <span>عدد الأفراد بالجلسة:</span>
                  <strong>{session.guestCount || 1} ضيوف</strong>
                </div>
                {session.customerPhone && session.customerPhone !== "0000000000" && (
                  <div className="meta-row">
                    <span>رقم العميل:</span>
                    <strong className="cell-num">{session.customerPhone}</strong>
                  </div>
                )}
                <div className="meta-row">
                  <span>وقت بدء الجلسة:</span>
                  <span>
                    {session.openedAt
                      ? new Date(session.openedAt).toLocaleTimeString("ar-EG", {
                          hour: "2-digit",
                          minute: "2-digit"
                        })
                      : "—"}
                  </span>
                </div>
              </div>
            )}

            {/* Financial breakdown */}
            <div className="table-financial-breakdown">
              <div className="fin-row">
                <span>المجموع الفرعي:</span>
                <span className="cell-num">{order?.subtotal || order?.total || "0"} ج.م</span>
              </div>
              {Number(order?.discount) > 0 && (
                <div className="fin-row fin-row--discount">
                  <span>الخصم:</span>
                  <span className="cell-num">-{order.discount} ج.م</span>
                </div>
              )}
              {Number(order?.tax) > 0 && (
                <div className="fin-row">
                  <span>الضريبة:</span>
                  <span className="cell-num">+{order.tax} ج.م</span>
                </div>
              )}
              <div className="fin-row fin-row--net">
                <span>إجمالي الفاتورة:</span>
                <span className="cell-num fin-total">{order?.total || "0"} ج.م</span>
              </div>
              <div className="fin-row">
                <span>المدفوع:</span>
                <span className="cell-num">{order?.paidAmount || "0"} ج.م</span>
              </div>
              <div className="fin-row fin-row--due">
                <span>المتبقي للدفع:</span>
                <span className="cell-num fin-due">{order?.balanceDue || order?.total || "0"} ج.م</span>
              </div>
            </div>

            {/* Action Buttons */}
            {isOccupied && (
              <div className="table-pos-actions">
                <button
                  type="button"
                  className="btn-checkout-pos"
                  onClick={() => setCheckoutOpen(true)}
                  disabled={close.isPending}
                  title="سداد الفاتورة وإغلاق الطاولة (F9)"
                >
                  <CreditCard size={18} />
                  <span>تحصيل وإغلاق الطاولة (F9)</span>
                </button>

                <div className="pos-btn-grid">
                  <button
                    type="button"
                    className="btn-pos-secondary"
                    onClick={() => setTransferOpen(true)}
                    disabled={transfer.isPending}
                  >
                    <ArrowLeftRight size={15} />
                    <span>نقل الطاولة</span>
                  </button>

                  <PrintDocument
                    title={`كشف حساب طاولة ${tableNo}`}
                    loadPrintData={() => ordersApi.sessionPrint(sessionId)}
                    render={(data) => <TableSessionSheet payload={data} />}
                    trigger={
                      <button type="button" className="btn-pos-secondary">
                        <Printer size={15} />
                        <span>طباعة الكشف</span>
                      </button>
                    }
                  />
                </div>

                <ConfirmAction
                  title="إلغاء جلسة الطاولة بالكامل"
                  message="سيتم إلغاء طلب الجلسة وإعادة الطاولة لحالة الشغور. يرجى إدخال سبب الإلغاء:"
                  requireReason
                  pending={cancel.isPending}
                  danger
                  onConfirm={handleCancelSession}
                  trigger={
                    <button type="button" className="btn-cancel-session">
                      <Ban size={14} />
                      إلغاء الجلسة بالكامل
                    </button>
                  }
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Checkout Modal (Full Cash / Full Card / Split) */}
      <TableCheckoutModal
        isOpen={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        onConfirm={handleCheckoutConfirm}
        totalDue={order?.balanceDue || order?.total || "0"}
        isPending={close.isPending}
      />

      {/* Transfer Table Modal */}
      <TableTransferModal
        isOpen={transferOpen}
        onClose={() => setTransferOpen(false)}
        onConfirm={handleTransferConfirm}
        currentTableNumber={tableNo}
        availableTables={availableTables}
        isPending={transfer.isPending}
      />

      {/* Reservation Modal */}
      <TableReservationModal
        isOpen={reserveOpen}
        onClose={() => setReserveOpen(false)}
        onConfirm={handleReserveConfirm}
        tableNumber={tableNo}
        isPending={reserve.isPending}
      />

      {/* Void Item Confirmation Modal */}
      {voidingItemId && (
        <ConfirmAction
          title="إلغاء صنف من طلب الطاولة"
          message="يرجى توضيح سبب إلغاء هذا الصنف قبل الحذف:"
          requireReason
          pending={voidItem.isPending}
          danger
          isOpen={Boolean(voidingItemId)}
          onClose={() => setVoidingItemId(null)}
          onConfirm={handleVoidItemConfirm}
        />
      )}
    </div>
  );
}
