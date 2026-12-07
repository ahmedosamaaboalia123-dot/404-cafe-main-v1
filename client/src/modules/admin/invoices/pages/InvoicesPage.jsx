import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Search, Printer, FileText } from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { DateTime, Money, PrintDocument, ServerPagination } from "@/shared/components";
import { useDebounce } from "@/shared/hooks/useDebounce";
import { ordersApi } from "@/modules/admin/orders/api/orders.api";
import { useInvoices } from "@/modules/admin/orders/hooks/order.queries";
import OrderInvoiceSheet from "@/modules/admin/orders/components/OrderInvoiceSheet";
import "@/modules/admin/orders/styles/OrderHistoryPage.css";

const FULFILLMENT_MAP = {
  TABLE: "طاولة (صالة)",
  DINE_IN: "داخل المطعم",
  TAKEAWAY: "سفري (تك أواي)",
  DELIVERY: "توصيل",
  PICKUP: "استلام من الفرع"
};

const STATUS_BADGES = {
  FINAL: { label: "معتمدة", className: "badge--finalized" },
  PAID: { label: "مدفوعة بالكامل", className: "badge--paid" },
  FINALIZED: { label: "معتمدة", className: "badge--finalized" },
  COMPLETED: { label: "مكتملة", className: "badge--completed" },
  REFUNDED: { label: "مسترجعة", className: "badge--refunded" },
  CANCELLED: { label: "ملغاة", className: "badge--cancelled" }
};

export default function InvoicesPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search.trim(), 300);
  const q = useInvoices({ page, limit: 10, ...(debouncedSearch ? { search: debouncedSearch } : {}) });

  const totalCount = q.data?.meta?.total ?? q.data?.summary?.total ?? q.data?.items?.length ?? 0;

  const handleRecordPrint = async (invoiceId) => {
    const key = globalThis.crypto?.randomUUID?.() || `inv-print-${invoiceId}-${Date.now()}`;
    const res = await ordersApi.recordInvoicePrint(invoiceId, key);
    void queryClient.invalidateQueries({ queryKey: ["invoices"] });
    return res;
  };

  return (
    <div className="history-page" dir="rtl">
      <PageHeader
        title="فواتير المبيعات الضريبية"
        breadcrumbs={["الطلبات", "الفواتير الضريبية"]}
        icon={FileText}
      />

      <div className="history-toolbar" style={{ display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap", marginBottom: "16px" }}>
        <div style={{ position: "relative", minWidth: "260px", flex: "1 1 280px" }}>
          <Search size={16} style={{ position: "absolute", top: "50%", right: "12px", transform: "translateY(-50%)", color: "var(--text-secondary)", pointerEvents: "none" }} />
          <input
            aria-label="بحث في الفواتير"
            placeholder="بحث برقم الفاتورة أو رقم الطلب أو اسم/هاتف العميل..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            style={{ width: "100%", paddingRight: "36px" }}
          />
        </div>
        <span style={{ fontSize: "var(--fs-sm)", color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
          إجمالي الفواتير المسجلة: <strong>{totalCount}</strong>
        </span>
      </div>

      {q.error && (
        <p role="alert" className="history-error-alert" style={{ color: "var(--danger)", padding: "12px", background: "var(--danger-bg, #fde8e8)", borderRadius: "8px", margin: "0 0 16px" }}>
          {q.error?.response?.data?.error?.messageAr || q.error.message}
        </p>
      )}

      <div className="history-table-wrapper">
        <table className="history-table">
          <thead>
            <tr>
              <th>رقم الفاتورة</th>
              <th>الطلب / العميل</th>
              <th>نوع الطلب</th>
              <th>الإجمالي الشامل</th>
              <th>حالة الفاتورة</th>
              <th>تاريخ الإصدار</th>
              <th>مرات الطباعة</th>
              <th>طباعة الإيصال</th>
            </tr>
          </thead>
          <tbody>
            {(q.data?.items || []).map((i) => {
              const statusInfo = STATUS_BADGES[i.status] || { label: i.status || "معتمدة", className: "badge--default" };
              return (
                <tr key={i.id}>
                  <td>
                    <strong style={{ fontFamily: "monospace", color: "var(--primary)" }}>{i.invoiceNumber}</strong>
                  </td>
                  <td>
                    <div style={{ fontWeight: 600 }}>{i.orderNumber || "—"}</div>
                    {i.customerName && (
                      <small style={{ color: "var(--text-secondary)" }}>{i.customerName}</small>
                    )}
                  </td>
                  <td>
                    <span>{FULFILLMENT_MAP[i.fulfillmentType] || i.fulfillmentType || "—"}</span>
                  </td>
                  <td>
                    <strong style={{ color: "var(--text-main)" }}>
                      <Money value={i.totals?.total} />
                    </strong>
                  </td>
                  <td>
                    <span
                      style={{
                        display: "inline-block",
                        padding: "3px 8px",
                        borderRadius: "12px",
                        fontSize: "0.8rem",
                        fontWeight: 600,
                        background: i.status === "REFUNDED" ? "#fee2e2" : i.status === "CANCELLED" ? "#f3f4f6" : "#e6f4ea",
                        color: i.status === "REFUNDED" ? "#991b1b" : i.status === "CANCELLED" ? "#4b5563" : "#137333"
                      }}
                    >
                      {statusInfo.label}
                    </span>
                  </td>
                  <td>
                    <DateTime value={i.finalizedAt} />
                  </td>
                  <td>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                      <Printer size={13} style={{ color: "var(--text-secondary)" }} />
                      <span>{i.printCount || 0}</span>
                    </span>
                  </td>
                  <td>
                    <PrintDocument
                      title={`فاتورة ضريبية ${i.invoiceNumber}`}
                      loadPrintData={() => ordersApi.invoicePrint(i.id)}
                      recordPrintEvent={() => handleRecordPrint(i.id)}
                      render={(data) => (
                        <OrderInvoiceSheet
                          payload={data?.invoice?.payload}
                          invoice={data?.invoice}
                        />
                      )}
                    />
                  </td>
                </tr>
              );
            })}
            {!q.isLoading && (!q.data?.items || q.data.items.length === 0) && (
              <tr>
                <td colSpan={8} style={{ textAlign: "center", padding: "32px", color: "var(--text-secondary)" }}>
                  <FileText size={32} style={{ margin: "0 auto 8px", opacity: 0.5, display: "block" }} />
                  <span>لا توجد فواتير مطابقة لعملية البحث</span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <ServerPagination
        meta={q.data?.meta}
        onPageChange={setPage}
        disabled={q.isFetching}
        label="فاتورة"
      />
    </div>
  );
}
