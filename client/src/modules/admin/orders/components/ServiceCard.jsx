import { useState } from "react";
import { Bell, Check, Clock, ShoppingCart, CheckCheck, AlertCircle, XCircle, ChevronDown, ChevronUp } from "lucide-react";
import { formatDecimal } from "@/shared/utils/decimal";
import { adminTypeText as typeText } from "@/modules/table/constants/serviceTypes";

const money = (value) =>
  `${formatDecimal(value || 0, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;

function ServiceOrder({ order }) {
  const [expanded, setExpanded] = useState(false);
  const items = Array.isArray(order?.items) ? order.items : [];
  const collapsible = items.length > 2;
  const visibleItems = collapsible && !expanded ? items.slice(0, 2) : items;
  return (
    <div className="service-order" dir="rtl">
      <div className="service-order-head">
        <span className="service-order-ref">
          {order.proposalNumber}
          {order.orderNumber ? ` ← ${order.orderNumber}` : ""}
        </span>
        <span className="service-order-count">{order.quantityCount} قطعة</span>
        <strong className="service-order-total">{money(order.subtotal)}</strong>
      </div>
      <ul className="service-order-items">
        {visibleItems.map((item, index) => (
          <li key={`${item.productName}-${index}`}>
            <span className="service-order-qty">{item.quantity}×</span>
            <span className="service-order-name">
              {item.productName}
              {item.sizeName ? ` — ${item.sizeName}` : ""}
            </span>
            <span className="service-order-line">{money(item.lineSubtotal)}</span>
            {item.notes ? <span className="service-order-note">{item.notes}</span> : null}
          </li>
        ))}
      </ul>
      {collapsible && (
        <button
          type="button"
          className="btn-toggle-order-items"
          onClick={() => setExpanded((prev) => !prev)}
          style={{ marginTop: "6px", background: "none", border: "none", color: "#2563eb", fontSize: "12px", fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "4px", padding: 0 }}
        >
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          {expanded ? "طي التفاصيل" : `عرض كل الأصناف (${items.length})`}
        </button>
      )}
    </div>
  );
}

// Chromatic SLA duration calculation (TBL-UI03, TSV-U08)
function SlaDurationBadge({ requestedAt, status, handledAt, currentNow }) {
  const isFinished = status === "RESOLVED" || status === "CANCELLED";
  const start = requestedAt ? new Date(requestedAt).getTime() : (currentNow || Date.now());
  const end = isFinished && handledAt ? new Date(handledAt).getTime() : (currentNow || Date.now());
  const elapsedSeconds = Math.max(0, Math.floor((end - start) / 1000));

  const mins = Math.floor(elapsedSeconds / 60);
  const secs = elapsedSeconds % 60;
  const timeFormatted = `${mins}:${String(secs).padStart(2, "0")}`;

  let slaClass = "sla-badge--green";
  if (mins >= 5) slaClass = "sla-badge--red-pulse";
  else if (mins >= 3) slaClass = "sla-badge--amber";

  return (
    <span className={`sla-badge ${slaClass}`} title="مدة الانتظار">
      <Clock size={12} />
      <span>{timeFormatted} د</span>
    </span>
  );
}

// TSV-C16: single-responsibility card extracted from the list.
export default function ServiceCard({ service, finished, pendingId, sharedNow, onStatusChange, onCancel, onTransfer }) {
  const isAcknowledged = service.status === "IN_PROGRESS";
  const isRepeated = !finished && (service.repeatCount || 0) > 0;
  const isUrgent = !finished && (service.priority === "HIGH" || service.type === "CALL_WAITER");
  return (
              <article
                                className={`service-card ${
                  finished
                    ? "service-card--done"
                    : isRepeated
                    ? "service-card--repeated"
                    : isUrgent
                    ? "service-card--urgent"
                    : isAcknowledged
                    ? "service-card--in-progress"
                    : "service-card--active"
                }`}
              >
                <div className={`service-icon ${finished ? "done" : isAcknowledged ? "progress" : ""}`}>
                  {finished ? (
                    <Check size={20} />
                  ) : isAcknowledged ? (
                    <CheckCheck size={20} />
                  ) : (
                    <Bell size={20} />
                  )}
                </div>

                <div className="service-info">
                  <span className="service-type">
                    {service.purpose === "ORDER_REVIEW"
                      ? "عميل يريد الطلب — مراجعة طلب"
                      : typeText[service.type] || service.details || service.type}
                  </span>
                  <span className="service-table">
                    <span className="service-table-badge">طاولة {service.tableNumber}</span>
                    {service.requestedQuantity > 0 && (
                      <span className="service-qty-badge">الكمية: {service.requestedQuantity}</span>
                    )}
                    {(service.repeatCount || 0) > 0 && (
                      <span className="repeat-badge">تم التكرار ×{service.repeatCount}</span>
                    )}
                    {service.problemCategory && (
                      <span className="problem-category-badge">{service.problemCategory}</span>
                    )}
                    {service.purpose === "ORDER_REVIEW" ? " • سلة العميل" : ""}
                    {service.details && service.purpose !== "ORDER_REVIEW" && (
                      <span className="service-details-note"> ({service.details})</span>
                    )}
                  </span>
                </div>

                <div className="service-time">
                  <SlaDurationBadge
                    requestedAt={service.requestedAt}
                    status={service.status}
                    handledAt={service.handledAt}
                    currentNow={sharedNow}
                  />
                  {service.priority === "HIGH" && (
                    <span className="priority-badge">
                      <AlertCircle size={12} />
                      عاجل
                    </span>
                  )}
                  {isAcknowledged && (
                    <span className="ack-badge">جاري الخدمة</span>
                  )}
                </div>

                {!finished && (
                  <div className="service-actions-row">
                    {/* Resolve Button (TSV-F07) */}
                    <button
                      type="button"
                      className="btn-mark-done"
                      disabled={pendingId === service.id}
                      onClick={() => onStatusChange(service.id, service.version, "تم التعامل مع الطلب")}
                    >
                      <Check size={15} />
                      {pendingId === service.id ? "جاري..." : "تم التعامل"}
                    </button>

                    {/* Admin Cancel Button (TSV-F07) */}
                    {onCancel && (
                      <button
                        type="button"
                        className="btn-cancel-service"
                        disabled={pendingId === service.id}
                        onClick={() => onCancel(service.id, service.version, "تم إلغاء الطلب من الإدارة")}
                      >
                        <XCircle size={15} />
                        {pendingId === service.id ? "جاري..." : "إلغاء الطلب"}
                      </button>
                    )}

                    {/* Proposal to Sales Transfer */}
                    {service.purpose === "ORDER_REVIEW" &&
                      service.tableId &&
                      Array.isArray(service.order?.items) &&
                      service.order.items.length > 0 && (
                        <button
                          type="button"
                          className="btn-transfer-sales"
                          onClick={() => onTransfer(service)}
                        >
                          <ShoppingCart size={15} />
                          نقل للبيع
                        </button>
                      )}
                  </div>
                )}

                {service.order ? <ServiceOrder order={service.order} /> : null}
              </article>
  );
}
