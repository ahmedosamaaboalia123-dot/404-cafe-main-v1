import { useState } from "react";
import { History, Search } from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { DateTime, Money, PrintDocument, ServerPagination } from "@/shared/components";
import { useDebounce } from "@/shared/hooks/useDebounce";
import { ordersApi } from "../api/orders.api";
import { useOrderHistory } from "../hooks/order.queries";
import OrderInvoiceSheet from "../components/OrderInvoiceSheet";
import "../styles/OrderHistoryPage.css";

const FULFILLMENT_LABELS = {
  TAKEAWAY: "تيك أواي (سفري)",
  DELIVERY: "توصيل أونلاين",
  DINE_IN: "طاولة (صالة)"
};

const PAYMENT_LABELS = {
  PENDING: "غير مدفوع",
  COLLECTED: "محصّل جزئياً / مع المندوب",
  SETTLED: "مدفوع بالكامل",
  PARTIALLY_REFUNDED: "مسترجع جزئياً",
  REFUNDED: "مسترجع بالكامل"
};

const STATUS_LABELS = {
  CONFIRMED: "مؤكد",
  PREPARING: "جاري التحضير",
  READY: "جاهز للتسليم",
  OUT_FOR_DELIVERY: "خارج للتوصيل",
  COMPLETED: "مكتمل",
  CANCELLED: "ملغي"
};

export default function OrderHistoryPage() {
  const [group, setGroup] = useState("online");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search.trim(), 300);

  const query = useOrderHistory({
    group,
    page,
    limit: 10,
    ...(status ? { status } : {}),
    ...(debouncedSearch ? { search: debouncedSearch } : {})
  });

  return (
    <div className="history-page" dir="rtl">
      <PageHeader title="سجل الطلبات" breadcrumbs={["الطلبات", "السجل"]} icon={History} />

      <div className="prep-tabs" style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center", marginBottom: "16px" }}>
        <button
          type="button"
          className={group === "online" ? "prep-tab active" : "prep-tab"}
          onClick={() => {
            setGroup("online");
            setPage(1);
          }}
        >
          أونلاين وتيك أواي
        </button>
        <button
          type="button"
          className={group === "tables" ? "prep-tab active" : "prep-tab"}
          onClick={() => {
            setGroup("tables");
            setPage(1);
          }}
        >
          الطاولات
        </button>

        <select
          aria-label="تصفية حسب الحالة"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">كل الحالات</option>
          <option value="CONFIRMED">مؤكد</option>
          <option value="PREPARING">جاري التحضير</option>
          <option value="READY">جاهز للتسليم</option>
          <option value="OUT_FOR_DELIVERY">خارج للتوصيل</option>
          <option value="COMPLETED">مكتمل</option>
          <option value="CANCELLED">ملغي</option>
        </select>

        <div style={{ position: "relative", minWidth: "240px", flex: "1 1 240px" }}>
          <Search
            size={15}
            style={{
              position: "absolute",
              top: "50%",
              right: "10px",
              transform: "translateY(-50%)",
              color: "var(--text-secondary)",
              pointerEvents: "none"
            }}
          />
          <input
            aria-label="بحث في سجل الطلبات"
            placeholder="بحث برقم الطلب أو اسم/هاتف العميل..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            style={{ width: "100%", paddingRight: "32px" }}
          />
        </div>
      </div>

      {query.error && (
        <p role="alert" style={{ color: "var(--danger)", marginBottom: "12px" }}>
          {query.error?.response?.data?.error?.messageAr || query.error.message}
        </p>
      )}

      <div className="history-table-wrapper">
        <table className="history-table">
          <thead>
            <tr>
              <th>رقم الطلب</th>
              <th>العميل</th>
              <th>النوع</th>
              <th>الإجمالي</th>
              <th>حالة الدفع</th>
              <th>الحالة</th>
              <th>التاريخ</th>
              <th>الفاتورة</th>
            </tr>
          </thead>
          <tbody>
            {(query.data?.items || []).map((o) => (
              <tr key={o.id}>
                <td>
                  <strong style={{ fontFamily: "monospace" }}>{o.orderNumber}</strong>
                </td>
                <td>
                  <div>{o.customer?.name || "—"}</div>
                  {o.customer?.phone && (
                    <small dir="ltr" style={{ color: "var(--text-secondary)" }}>
                      {o.customer.phone}
                    </small>
                  )}
                </td>
                <td>{FULFILLMENT_LABELS[o.fulfillmentType] || o.fulfillmentType}</td>
                <td>
                  <Money value={o.total} />
                </td>
                <td>{PAYMENT_LABELS[o.paymentStatus] || o.paymentStatus}</td>
                <td>{STATUS_LABELS[o.status] || o.status}</td>
                <td>
                  <DateTime value={o.createdAt} />
                </td>
                <td>
                  <PrintDocument
                    title={`فاتورة ${o.orderNumber}`}
                    loadPrintData={() => ordersApi.print(o.id)}
                    render={(data) => <OrderInvoiceSheet payload={data} />}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {!query.isLoading && !query.data?.items?.length && (
        <p style={{ textAlign: "center", padding: "24px", color: "var(--text-secondary)" }}>
          لا توجد طلبات مطابقة.
        </p>
      )}

      <ServerPagination
        meta={query.data?.meta}
        onPageChange={setPage}
        disabled={query.isFetching}
        label="طلب"
      />
    </div>
  );
}
