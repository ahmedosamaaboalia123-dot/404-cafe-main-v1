import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  Clock3,
  Phone,
  Plus,
  Search,
  ShoppingBag,
  UserRound,
  Utensils
} from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { ServerPagination } from "@/shared/components";
import { useOnlineOrders } from "../hooks/order.queries";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import { queryKeys } from "@/api/queryKeys";
import "../styles/OrdersBoard.css";

const STATUS_LABELS = {
  CONFIRMED: "جاري التحضير",
  PREPARING: "جاري التحضير",
  READY: "جاهز للتسليم",
  DELIVERED: "تم التسليم",
  COMPLETED: "مكتمل",
  CANCELLED: "ملغي"
};

const formatTime = (isoString) => {
  if (!isoString) return "";
  try {
    const d = new Date(isoString);
    return d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
};

export default function TakeawayScreen() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [filterTab, setFilterTab] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  const q = useOnlineOrders({
    tab: filterTab === "COMPLETED" ? "completed" : "active",
    fulfillmentType: "TAKEAWAY",
    page,
    limit: 10
  });

  useRealtimeRoom({
    scope: "orders:takeaway",
    rooms: ["admin:orders"],
    enabled: true,
    onEvent: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.orders.all });
    }
  });

  const rawOrders = q.data?.items || [];

  // Filter & Search
  const filteredOrders = useMemo(() => {
    let list = rawOrders;
    if (filterTab === "PREPARING") {
      list = list.filter((o) => ["CONFIRMED", "PREPARING"].includes(o.status));
    } else if (filterTab === "READY") {
      list = list.filter((o) => o.status === "READY");
    } else if (filterTab === "COMPLETED") {
      list = list.filter((o) => ["DELIVERED", "COMPLETED"].includes(o.status));
    }

    const search = searchQuery.trim().toLowerCase();
    if (!search) return list;

    return list.filter((o) => {
      const num = String(o.orderNumber || o.id || "").toLowerCase();
      const name = String(o.customer?.name || "").toLowerCase();
      const phone = String(o.customer?.phone || "").toLowerCase();
      return num.includes(search) || name.includes(search) || phone.includes(search);
    });
  }, [rawOrders, filterTab, searchQuery]);

  const countPreparing = rawOrders.filter((o) =>
    ["CONFIRMED", "PREPARING"].includes(o.status)
  ).length;
  const countReady = rawOrders.filter((o) => o.status === "READY").length;
  const countCompleted = rawOrders.filter((o) =>
    ["DELIVERED", "COMPLETED"].includes(o.status)
  ).length;

  return (
    <div className="orders-board-page">
      <div className="orders-board-header">
        <PageHeader
          title="طلبات التيك أواي (سفري)"
          breadcrumbs={["الطلبات", "تيك أواي"]}
        />
        <button
          type="button"
          className="btn-new-order-top"
          onClick={() => navigate("/admin/orders/sales/takeaway/new")}
        >
          <Plus size={16} />
          <span>إنشاء طلب تيك أواي جديد</span>
        </button>
      </div>

      {/* شريط الإحصائيات (مماثل لـ tables-stats-row) */}
      <div className="orders-stats-row">
        <div className="orders-stat-card orders-stat-card--total">
          <span className="orders-stat-value">{rawOrders.length}</span>
          <span className="orders-stat-label">إجمالي طلبات السفري</span>
        </div>
        <div className="orders-stat-card orders-stat-card--preparing">
          <span className="orders-stat-value">{countPreparing}</span>
          <span className="orders-stat-label">جاري التحضير</span>
        </div>
        <div className="orders-stat-card orders-stat-card--ready">
          <span className="orders-stat-value">{countReady}</span>
          <span className="orders-stat-label">جاهز للتسليم</span>
        </div>
        <div className="orders-stat-card orders-stat-card--delegate">
          <span className="orders-stat-value">{countCompleted}</span>
          <span className="orders-stat-label">تم التسليم للعميل</span>
        </div>
      </div>

      {/* شريط التبويبات والبحث (مماثل لـ tables-toolbar) */}
      <div className="orders-toolbar">
        <div className="orders-tabs">
          <button
            type="button"
            className={`orders-tab ${filterTab === "ALL" ? "active" : ""}`}
            onClick={() => setFilterTab("ALL")}
          >
            الكل ({rawOrders.length})
          </button>
          <button
            type="button"
            className={`orders-tab ${filterTab === "PREPARING" ? "active" : ""}`}
            onClick={() => setFilterTab("PREPARING")}
          >
            جاري التحضير ({countPreparing})
          </button>
          <button
            type="button"
            className={`orders-tab ${filterTab === "READY" ? "active" : ""}`}
            onClick={() => setFilterTab("READY")}
          >
            جاهز للتسليم ({countReady})
          </button>
          <button
            type="button"
            className={`orders-tab ${filterTab === "COMPLETED" ? "active" : ""}`}
            onClick={() => setFilterTab("COMPLETED")}
          >
            مسلّم ({countCompleted})
          </button>
        </div>

        <div className="orders-search-box">
          <Search size={15} className="orders-search-icon" />
          <input
            type="text"
            className="orders-search-input"
            placeholder="بحث برقم الطلب أو اسم العميل أو الهاتف..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {q.error && (
        <p role="alert" className="sales-error">
          {q.error?.response?.data?.error?.messageAr || q.error.message}
        </p>
      )}

      {/* شبكة الكروت (مماثلة لـ tables-grid) */}
      <div className="orders-grid">
        {/* كارت إضافة طلب جديد سريع بالبداية */}
        <button
          type="button"
          className="order-board-card order-board-card--new"
          onClick={() => navigate("/admin/orders/sales/takeaway/new")}
        >
          <div className="order-board-card--new-icon">
            <Plus size={22} />
          </div>
          <span className="order-board-card--new-text">طلب تيك أواي جديد</span>
        </button>

        {filteredOrders.map((order) => {
          const isPreparing = ["CONFIRMED", "PREPARING"].includes(order.status);
          const isReady = order.status === "READY";
          const isCompleted = ["DELIVERED", "COMPLETED"].includes(order.status);

          let cardClass = "order-board-card";
          let badgeClass = "order-board-badge";
          if (isPreparing) {
            cardClass += " order-board-card--preparing";
            badgeClass += " order-board-badge--preparing";
          } else if (isReady) {
            cardClass += " order-board-card--ready";
            badgeClass += " order-board-badge--ready";
          } else if (isCompleted) {
            cardClass += " order-board-card--completed";
            badgeClass += " order-board-badge--completed";
          }

          const customerName = order.customer?.name || "عميل تيك أواي";
          const customerPhone = order.customer?.phone || "";
          const totalAmount = order.total || order.totals?.total || 0;
          const readyCount = order.progress?.ready || 0;
          const totalItems = order.progress?.total || order.items?.length || 0;

          return (
            <article
              key={order.id}
              className={cardClass}
              onClick={() => navigate(`/admin/orders/busy/takeaway/${order.id}`)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter") navigate(`/admin/orders/busy/takeaway/${order.id}`);
              }}
            >
              <div className="order-board-card__top">
                <span className="order-board-card__number">#{order.orderNumber}</span>
                <div className="order-board-card__badges">
                  <span className="order-board-badge order-board-badge--type">
                    <Utensils size={10} style={{ display: "inline", verticalAlign: "middle", marginLeft: 3 }} />
                    تيك أواي
                  </span>
                  <span className={badgeClass}>
                    {STATUS_LABELS[order.status] || order.status}
                  </span>
                </div>
              </div>

              <div className="order-board-card__meta">
                <div className="order-board-meta-row" title={`العميل: ${customerName}`}>
                  <UserRound size={12} className="order-board-meta-icon" />
                  <span className="order-board-customer-name">{customerName}</span>
                </div>
                {customerPhone && (
                  <div className="order-board-meta-row" title={`الهاتف: ${customerPhone}`}>
                    <Phone size={12} className="order-board-meta-icon" />
                    <span dir="ltr">{customerPhone}</span>
                  </div>
                )}
                {order.createdAt && (
                  <div className="order-board-meta-row" title="وقت إنشاء الطلب">
                    <Clock3 size={12} className="order-board-meta-icon" />
                    <span>{formatTime(order.createdAt)}</span>
                  </div>
                )}
              </div>

              <div className="order-board-card__info">
                <span className="order-board-pill order-board-pill--ready">
                  {readyCount}/{totalItems} جاهز
                </span>
                <span className="order-board-pill--total">
                  {Number(totalAmount).toFixed(2)} ج.م
                </span>
              </div>
            </article>
          );
        })}

        {!filteredOrders.length && !q.isLoading && (
          <div className="order-board-empty">
            <ShoppingBag size={32} />
            <p>لا توجد طلبات تيك أواي مطابقة حالياً</p>
          </div>
        )}
      </div>

      <ServerPagination
        meta={q.data?.meta}
        onPageChange={setPage}
        disabled={q.isFetching}
        label="طلب"
      />
    </div>
  );
}
