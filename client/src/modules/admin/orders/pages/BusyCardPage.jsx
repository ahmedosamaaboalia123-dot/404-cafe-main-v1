import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  Clock,
  MapPin,
  Phone,
  Truck,
  UserRound,
  Utensils,
  AlertTriangle,
  RotateCcw,
  CheckCircle2,
  XCircle,
  ShoppingBag
} from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { AsyncState, ConfirmAction, ConflictDialog, Money, PrintDocument } from "@/shared/components";
import { useAuthStore } from "@/store/authStore";
import { can } from "@/modules/auth/permissions/permission";
import { beginOperation, finishOperation } from "@/api/idempotency";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import { isConflict } from "@/api/apiError";
import { ordersApi } from "../api/orders.api";
import OrderInvoiceSheet from "../components/OrderInvoiceSheet";
import { useCancelOrder, useCompleteTakeaway, useReadyOrderItem, useReadyWholeOrder } from "../hooks/order.mutations";
import { useOrderDetails } from "../hooks/order.queries";
import { deliveryApi } from "../../delegates/api/delivery.api";
import "../styles/TableSummary.css";
import "../styles/BusyCardPage.css";

const useOrderDetailsQuery = (id) => {
  const details = useOrderDetails(id);
  return {
    ...details,
    data: details.data
      ? {
          order: details.data.order,
          items: details.data.items || [],
          timeline: details.data.timeline || [],
          payment: details.data.payment ?? null,
          delivery: details.data.delivery ?? null,
        }
      : details.data,
  };
};

const statusText = {
  PENDING: "جاري التحضير",
  CONFIRMED: "جاري التحضير",
  PREPARING: "جاري التحضير",
  READY: "جاهز للتسليم",
  ASSIGNED_TO_DELEGATE: "مع المندوب",
  OUT_FOR_DELIVERY: "خارج للتوصيل",
  DELIVERED: "تم التسليم",
  COMPLETED: "مكتمل",
  CANCELLED: "ملغي",
};

const itemStatusText = {
  CONFIRMED: "جاري التحضير",
  PREPARING: "جاري التحضير",
  READY: "جاهز",
  CANCELLED: "ملغي",
};

function AssignDelegate({ orderId, orderVersion, disabled }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const delegatesQuery = useQuery({
    queryKey: ["delegates", "available"],
    queryFn: () => deliveryApi.screen({ status: "ACTIVE", page: 1, limit: 10 }),
    enabled: open,
    staleTime: 15 * 1000,
  });

  const assign = useMutation({
    mutationFn: ({ delegateId, expectedOrderVersion }) =>
      deliveryApi.assign(
        orderId,
        { delegateId, expectedOrderVersion },
        beginOperation(`delivery:assign:${orderId}`)
      ),
    onSuccess: async () => {
      finishOperation(`delivery:assign:${orderId}`);
      setOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (e) => {
      finishOperation(`delivery:assign:${orderId}`);
      setError(e?.response?.data?.error?.messageAr || e.message);
    },
  });

  const options = (delegatesQuery.data?.delegates || []).filter(
    (d) => (d.activeOrderCount ?? 0) < (d.maxActiveOrders ?? 0)
  );

  if (!open) {
    return (
      <button
        type="button"
        className="btn-primary"
        style={{ width: "100%", minHeight: "42px", justifyContent: "center" }}
        disabled={disabled}
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        <Truck size={16} />
        <span>تسليم للمندوب</span>
      </button>
    );
  }

  return (
    <div className="delegate-dialog" role="dialog" aria-modal="true">
      <div className="delegate-dialog__content">
        <h3>تسليم الطلب للمندوب</h3>
        {error && <p role="alert" className="text-danger">{error}</p>}
        {delegatesQuery.isLoading ? (
          <p>جاري تحميل المندوبين...</p>
        ) : options.length ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            {options.map((delegate) => (
              <button
                key={delegate.id}
                type="button"
                className="btn-secondary"
                disabled={assign.isPending}
                onClick={() =>
                  assign.mutate({
                    delegateId: delegate.id,
                    expectedOrderVersion: orderVersion,
                  })
                }
              >
                {delegate.name} — {delegate.phone}
              </button>
            ))}
          </div>
        ) : (
          <p>لا يوجد مندوب متاح للتسليم حاليًا</p>
        )}
        <button
          type="button"
          className="btn-back"
          style={{ marginTop: "10px", width: "100%", justifyContent: "center" }}
          onClick={() => {
            setOpen(false);
            assign.reset();
          }}
        >
          إلغاء
        </button>
      </div>
    </div>
  );
}

export default function BusyCardPage() {
  const { type, id } = useParams();
  const navigate = useNavigate();
  const permissions = useAuthStore((state) => state.permissions);
  const [cancelling, setCancelling] = useState(false);
  const [actionError, setActionError] = useState("");

  const query = useOrderDetailsQuery(id);
  const cancelOrder = useCancelOrder();
  const completeTakeaway = useCompleteTakeaway();
  const readyItem = useReadyOrderItem();
  const readyWhole = useReadyWholeOrder();

  useRealtimeRoom({
    scope: `order:${id}`,
    rooms: ["admin:orders"],
    enabled: Boolean(id),
    onEvent: () => query.refetch(),
  });

  const order = query.data?.order || null;
  const items = query.data?.items || [];
  const timeline = query.data?.timeline || [];

  const isDelivery = order?.fulfillmentType === "DELIVERY" || type === "online";
  const sectionPath =
    order?.fulfillmentType === "DINE_IN"
      ? "/admin/orders/tables"
      : type === "takeaway"
      ? "/admin/orders/takeaway"
      : "/admin/orders/online";

  const pending = cancelOrder.isPending || completeTakeaway.isPending || readyItem.isPending || readyWhole.isPending;
  const conflict = [cancelOrder, completeTakeaway, readyItem, readyWhole].find(
    (m) => m.isError && isConflict(m.error)
  );
  const resetConflicts = () => {
    cancelOrder.resetAttempt();
    completeTakeaway.resetAttempt();
    readyItem.resetAttempt();
    readyWhole.resetAttempt();
  };

  const cancel = async (reason) => {
    if (cancelling) return;
    setCancelling(true);
    setActionError("");
    try {
      await cancelOrder.mutateAsync({
        orderId: id,
        body: { reason, expectedVersion: order.version },
      });
      navigate(sectionPath);
    } catch (e) {
      setActionError(e?.response?.data?.error?.messageAr || e.message);
    } finally {
      setCancelling(false);
    }
  };

  const complete = async () => {
    setActionError("");
    try {
      const due = Number(order.balanceDue ?? 0);
      await completeTakeaway.mutateAsync({
        orderId: id,
        body: {
          expectedVersion: order.version,
          ...(due > 0 ? { payment: { method: "CASH", amount: String(order.balanceDue) } } : {}),
        },
      });
      query.refetch();
    } catch (e) {
      setActionError(e?.response?.data?.error?.messageAr || e.message);
    }
  };

  const markItemReady = async (item) => {
    setActionError("");
    try {
      await readyItem.mutateAsync({
        itemId: item.id,
        body: {
          expectedItemVersion: item.version,
          expectedOrderVersion: order.version,
        },
      });
    } catch (e) {
      setActionError(e?.response?.data?.error?.messageAr || e.message);
    }
  };

  const markAllReady = async () => {
    setActionError("");
    try {
      await readyWhole.mutateAsync({
        orderId: order.id,
        body: { expectedVersion: order.version },
      });
    } catch (e) {
      setActionError(e?.response?.data?.error?.messageAr || e.message);
    }
  };

  const customerName = order?.customer?.name || order?.customerName || "عميل محلي";
  const customerPhone = order?.customer?.phone || order?.customerPhone || "";
  const customerAddress = order?.customer?.address || order?.customerAddress || "";
  const delegateName =
    order?.assignedDelegate?.name || query.data?.delivery?.delegateName || "";

  return (
    <div className="table-summary-page" dir="rtl">
      <AsyncState
        loading={query.isLoading}
        error={query.error}
        onRetry={query.refetch}
        empty={!query.isLoading && !order}
        emptyText="الطلب غير موجود"
      >
        {order && (
          <>
            {/* Header Bar — مطابق لصفحة الطاولة */}
            <div className="table-summary-header-row">
              <div className="table-summary-header-left">
                <button
                  type="button"
                  className="btn-back"
                  onClick={() => navigate(sectionPath)}
                  title="رجوع للقائمة"
                >
                  <ArrowRight size={16} />
                  <span>رجوع للقائمة</span>
                </button>
                <PageHeader
                  title={`طلب #${order.orderNumber}`}
                  breadcrumbs={[
                    "الطلبات",
                    isDelivery ? "الطلبات الأونلاين" : "طلبات التيك أواي",
                    `طلب #${order.orderNumber}`,
                  ]}
                />
              </div>

              <div className="table-summary-badges">
                <span
                  className={`table-badge-occupancy ${
                    ["CONFIRMED", "PREPARING"].includes(order.status)
                      ? "table-badge-occupancy--occupied"
                      : order.status === "READY"
                      ? "table-badge-occupancy--empty"
                      : ["ASSIGNED_TO_DELEGATE", "OUT_FOR_DELIVERY"].includes(order.status)
                      ? "table-badge-occupancy--reserved"
                      : "table-badge-occupancy--out_of_service"
                  }`}
                >
                  {statusText[order.status] || order.status}
                </span>

                <span className="table-badge-section">
                  {isDelivery ? (
                    <>
                      <Truck size={12} />
                      <span>توصيل أونلاين</span>
                    </>
                  ) : (
                    <>
                      <Utensils size={12} />
                      <span>سفري تيك أواي</span>
                    </>
                  )}
                </span>

                {order.channel === "CUSTOMER_WEB" ? (
                  <span className="table-badge-capacity" style={{ color: "#b91c1c" }}>
                    طلب من المتجر (ويب)
                  </span>
                ) : (
                  <span className="table-badge-capacity">
                    نقطة البيع الكاشير
                  </span>
                )}
              </div>
            </div>

            {/* Customer Profile Ribbon — مطابق لشريط العميل في صفحة الطاولة */}
            {(customerName || customerPhone || customerAddress || delegateName) && (
              <div className="table-customer-ribbon">
                <div className="customer-ribbon-left">
                  <UserRound size={14} className="text-muted" />
                  <span className="customer-ribbon-label">بيانات العميل:</span>
                  <strong className="customer-ribbon-name">{customerName}</strong>
                  {customerPhone && (
                    <span className="customer-ribbon-phone" dir="ltr">
                      ({customerPhone})
                    </span>
                  )}
                  {isDelivery && customerAddress && (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", color: "#64748b" }}>
                      <MapPin size={12} />
                      <span>{customerAddress}</span>
                    </span>
                  )}
                </div>
                {delegateName && (
                  <div className="customer-ribbon-loyalty">
                    <span className="loyalty-badge-pill" style={{ background: "#ede9fe", color: "#6d28d9", borderColor: "#ddd6fe" }}>
                      🛵 المندوب: {delegateName}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Alert / Error Bar */}
            {(actionError || cancelOrder.isError || completeTakeaway.isError || readyItem.isError) &&
              !conflict && (
                <div role="alert" className="table-summary-alert">
                  <div className="table-summary-alert__body">
                    <AlertTriangle size={18} className="alert-icon" />
                    <div className="alert-text">
                      <strong>تنبيه:</strong>
                      <span>
                        {actionError ||
                          cancelOrder.error?.message ||
                          completeTakeaway.error?.message ||
                          readyItem.error?.message}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-alert-resync"
                    onClick={() => {
                      setActionError("");
                      query.refetch();
                    }}
                  >
                    <RotateCcw size={14} />
                    <span>تحديث</span>
                  </button>
                </div>
              )}

            {/* 2-Column Split View — مطابق تماماً لـ TableSummaryPage */}
            <div className="table-split-view">
              {/* RIGHT COLUMN: Items ERP Table (65%) */}
              <div className="table-split-right">
                <div className="table-items-card">
                  <div className="table-items-card__head">
                    <div className="table-items-card__title-box">
                      <h3>أصناف الطلب ({items.length})</h3>
                      <span className="table-order-num">طلب #{order.orderNumber}</span>
                      <span
                        className={`table-order-status-badge table-order-status-badge--${order.status}`}
                      >
                        {statusText[order.status] || order.status}
                      </span>
                    </div>
                    {order.createdAt && (
                      <span style={{ fontSize: "12px", color: "#6b7280", fontVariantNumeric: "tabular-nums" }}>
                        <Clock size={12} style={{ display: "inline", verticalAlign: "middle", marginLeft: 4 }} />
                        {new Date(order.createdAt).toLocaleTimeString("ar-EG", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    )}
                  </div>

                  {/* جدول أصناف ERP كثيف واحترافي مطابق للطاولة */}
                  <div className="table-erp-container">
                    <table className="table-erp-table">
                      <thead>
                        <tr>
                          <th style={{ width: "36px" }}>#</th>
                          <th>الصنف</th>
                          <th style={{ width: "100px" }}>الحجم / النوع</th>
                          <th style={{ width: "60px" }}>الكمية</th>
                          <th style={{ width: "90px" }}>سعر الوحدة</th>
                          <th style={{ width: "95px" }}>الإجمالي</th>
                          <th style={{ width: "110px" }}>الحالة</th>
                          <th style={{ width: "80px" }}>إجراء</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((item, idx) => {
                          const isItemReady = item.status === "READY";
                          const isPreparing = item.status === "PREPARING";
                          const canReady = isPreparing && can(permissions, "preparation.update");

                          return (
                            <tr
                              key={item.id || idx}
                              className={item.status === "CANCELLED" ? "row-cancelled" : ""}
                            >
                              <td className="cell-num">{idx + 1}</td>
                              <td>
                                <span className="item-name">{item.productName}</span>
                                {item.addonNames?.length > 0 && (
                                  <span className="item-addons">
                                    + {item.addonNames.join("، ")}
                                  </span>
                                )}
                                {item.notes && (
                                  <span className="item-notes">📝 {item.notes}</span>
                                )}
                              </td>
                              <td>{[item.typeName, item.sizeName].filter(Boolean).join(" - ") || "—"}</td>
                              <td className="cell-num">×{item.quantity}</td>
                              <td className="cell-num">
                                <Money value={item.unitSellingPrice || (item.lineSubtotal / (item.quantity || 1))} />
                              </td>
                              <td className="cell-num cell-subtotal">
                                <Money value={item.lineSubtotal} />
                              </td>
                              <td>
                                <span className={`item-badge item-badge--${item.status}`}>
                                  {itemStatusText[item.status] || item.status}
                                </span>
                              </td>
                              <td>
                                {canReady && (
                                  <button
                                    type="button"
                                    className="btn-add-items"
                                    style={{ height: "26px", padding: "0 8px", fontSize: "11px", background: "#059669" }}
                                    disabled={pending}
                                    onClick={() => markItemReady(item)}
                                    title="تعليم هذا الصنف كجاهز"
                                  >
                                    <Check size={12} />
                                    <span>جاهز</span>
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                        {!items.length && (
                          <tr>
                            <td colSpan={8} style={{ textAlign: "center", padding: "20px", color: "#9ca3af" }}>
                              لا توجد أصناف في هذا الطلب
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* تتبع مسار الطلب (Timeline) أسفل الأصناف */}
                {timeline.length > 0 && (
                  <div className="table-items-card" style={{ marginTop: "14px" }}>
                    <div className="table-items-card__head">
                      <h3>سجل مراحل الطلب والعمليات</h3>
                    </div>
                    <div style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: "8px" }}>
                      {timeline.map((step, index) => (
                        <div
                          key={step.sequence ?? index}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            padding: "8px 12px",
                            background: "#f9fafb",
                            border: "1px solid #e5e7eb",
                            fontSize: "12px",
                          }}
                        >
                          <span style={{ fontWeight: 700, color: "#111827" }}>
                            {statusText[step.toStatus] || step.toStatus}
                          </span>
                          <span style={{ color: "#6b7280", fontVariantNumeric: "tabular-nums" }}>
                            {step.occurredAt ? new Date(step.occurredAt).toLocaleString("ar-EG") : "—"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* LEFT COLUMN: Financial Summary & Quick POS Actions (35%) */}
              <div className="table-split-left">
                <div className="table-summary-card">
                  <div className="table-summary-card__header">
                    <h4>ملخص الحساب والطلب</h4>
                    <span className="session-tag">#{order.orderNumber}</span>
                  </div>

                  <div className="table-session-meta">
                    <div className="meta-row">
                      <span>نوع الطلب:</span>
                      <strong>{isDelivery ? "🛵 توصيل أونلاين" : "🥡 سفري (تيك أواي)"}</strong>
                    </div>
                    <div className="meta-row">
                      <span>العميل:</span>
                      <strong>{customerName}</strong>
                    </div>
                    {customerPhone && (
                      <div className="meta-row">
                        <span>الهاتف:</span>
                        <strong className="cell-num" dir="ltr">{customerPhone}</strong>
                      </div>
                    )}
                    {order.createdAt && (
                      <div className="meta-row">
                        <span>وقت التسجيل:</span>
                        <span>
                          {new Date(order.createdAt).toLocaleTimeString("ar-EG", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* تفاصيل الحساب والماليات */}
                  <div className="table-financial-breakdown">
                    <div className="fin-row">
                      <span>عدد الأصناف:</span>
                      <span className="cell-num">{items.filter((i) => i.status !== "CANCELLED").length} صنف</span>
                    </div>
                    <div className="fin-row">
                      <span>المجموع الفرعي:</span>
                      <span className="cell-num">
                        <Money value={order.totals?.subtotal ?? order.subtotal ?? order.total ?? 0} />
                      </span>
                    </div>
                    {Number(order.totals?.deliveryFee ?? 0) > 0 && (
                      <div className="fin-row">
                        <span>رسوم التوصيل:</span>
                        <span className="cell-num">
                          <Money value={order.totals?.deliveryFee} />
                        </span>
                      </div>
                    )}
                    {Number(order.totals?.tax ?? 0) > 0 && (
                      <div className="fin-row">
                        <span>الضريبة:</span>
                        <span className="cell-num">
                          <Money value={order.totals?.tax} />
                        </span>
                      </div>
                    )}
                    {Number(order.paidAmount ?? 0) > 0 && (
                      <div className="fin-row">
                        <span>المدفوع:</span>
                        <span className="cell-num">
                          <Money value={order.paidAmount} />
                        </span>
                      </div>
                    )}
                    <div className="fin-row fin-row--net">
                      <span>الإجمالي المستحق:</span>
                      <span className="cell-num fin-total">
                        <Money value={order.balanceDue ?? order.total ?? 0} />
                      </span>
                    </div>
                  </div>

                  {/* أزرار العمليات والإجراءات */}
                  <div className="table-summary-actions" style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "14px" }}>
                    {items.some((item) => item.status === "PREPARING") &&
                      can(permissions, "preparation.update") && (
                        <button
                          type="button"
                          className="btn-primary"
                          style={{ width: "100%", minHeight: "40px", justifyContent: "center", background: "#059669" }}
                          disabled={pending}
                          onClick={markAllReady}
                        >
                          <Check size={16} />
                          <span>{readyWhole.isPending ? "جاري التجهيز..." : "تجهيز كل الأصناف"}</span>
                        </button>
                      )}

                    {order.status === "READY" && isDelivery && can(permissions, "delivery.manage") && (
                      <AssignDelegate
                        orderId={id}
                        orderVersion={order.version}
                        disabled={pending}
                      />
                    )}

                    {order.status === "READY" && !isDelivery && can(permissions, "orders.complete") && (
                      <button
                        type="button"
                        className="btn-primary"
                        style={{ width: "100%", minHeight: "42px", justifyContent: "center" }}
                        disabled={pending}
                        onClick={complete}
                      >
                        <CheckCircle2 size={16} />
                        <span>
                          {completeTakeaway.isPending
                            ? "جاري التسليم..."
                            : Number(order.balanceDue ?? 0) > 0
                            ? "تسليم الطلب للعميل ومحاسبة"
                            : "تسليم وإتمام الطلب"}
                        </span>
                      </button>
                    )}

                    {order.status !== "CANCELLED" && (
                      <div style={{ display: "flex", justifyContent: "center" }}>
                        <PrintDocument
                          title={`فاتورة ${order.orderNumber}`}
                          loadPrintData={() => ordersApi.print(order.id)}
                          render={(data) => <OrderInvoiceSheet payload={data} />}
                        />
                      </div>
                    )}

                    {["CONFIRMED", "PREPARING", "READY"].includes(order.status) &&
                      !items.some((item) => item.status === "READY") &&
                      can(permissions, "orders.cancel") && (
                        <ConfirmAction
                          title={`إلغاء الطلب #${order.orderNumber}`}
                          message="سيتم إرجاع المخزون المحجوز واسترجاع أي نقدية محصّلة تلقائياً من الدرج."
                          confirmLabel="نعم، إلغاء الطلب"
                          danger
                          pending={cancelling}
                          requireReason
                          onConfirm={cancel}
                        >
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                            <XCircle size={15} />
                            <span>{cancelling ? "جاري الإلغاء..." : "إلغاء الطلب"}</span>
                          </span>
                        </ConfirmAction>
                      )}
                  </div>
                </div>
              </div>
            </div>

            <ConflictDialog
              open={Boolean(conflict)}
              onClose={() => {
                resetConflicts();
              }}
              onReload={async () => {
                resetConflicts();
                await query.refetch();
              }}
              pending={false}
            />
          </>
        )}
      </AsyncState>
    </div>
  );
}
