import { useState } from "react";
import { ClipboardList, Download } from "lucide-react";
import { AsyncState, Money, ServerPagination } from "@/shared/components";
import { PURCHASE_TABS } from "../adapters/purchase.adapter";
import { usePurchasesScreen } from "../hooks/purchase.queries";
import "./GroupsTable.css";

const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return date.toLocaleDateString("ar-EG");
};

export default function GroupsTable({ onOpen, onCreateNew }) {
  const [tab, setTab] = useState("unregistered");
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const query = usePurchasesScreen({
    tab,
    page,
    limit: 10,
    search: search.trim() || undefined,
    from: from || undefined,
    to: to || undefined,
  });
  const groups = query.data?.groups || [];
  const summary = query.data?.summary;

  const changeTab = (value) => {
    setTab(value);
    setPage(1);
  };

  // PUR-U18: Direct CSV/Excel Export for Purchase Groups Table
  const handleExportCSV = () => {
    if (!groups.length) return;
    const headers = ["رقم المجموعة", "فاتورة المورد", "تاريخ الفاتورة", "الحالة", "البنود المسجلة", "إجمالي البنود", "الإجمالي"];
    const rows = groups.map((g) => [
      `"${g.groupNo || ""}"`,
      `"${g.supplierInvoiceRef || ""}"`,
      `"${g.invoiceDate || ""}"`,
      `"${g.statusLabel || g.status}"`,
      g.registeredCount || 0,
      g.itemCount || 0,
      typeof g.subtotal === "number" ? g.subtotal : Number(g.subtotal) || 0
    ]);
    const csvContent = "\uFEFF" + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `purchases_${tab}_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <section className="purchase-groups-card" aria-label="مجموعات الشراء">
      {(summary || query.isLoading) && (
        <div className="purchase-groups-summary">
          <article>
            <span>مسودة</span>
            <strong>{summary?.draft ?? 0}</strong>
          </article>
          <article>
            <span>مقسمة</span>
            <strong>{summary?.split ?? 0}</strong>
          </article>
          <article>
            <span>مسجلة جزئيًا</span>
            <strong>{summary?.partiallyRegistered ?? 0}</strong>
          </article>
          <article>
            <span>مسجلة</span>
            <strong>{summary?.registered ?? 0}</strong>
          </article>
        </div>
      )}

      {/* PUR-F17: ERP Multi-Criteria Filter Toolbar */}
      <div className="purchase-filters-toolbar" style={{ display: "flex", gap: "12px", padding: "12px 16px", background: "var(--bg-card, #fff)", borderBottom: "1px solid var(--border-color, #e5e7eb)", flexWrap: "wrap", alignItems: "center" }}>
        <input
          type="text"
          className="purchase-input"
          placeholder="بحث برقم المجموعة أو فاتورة المورد..."
          value={search}
          style={{ flex: "1 1 220px", fontSize: "0.875rem" }}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span style={{ fontSize: "0.8rem", color: "#6b7280" }}>من:</span>
          <input
            type="date"
            className="purchase-input"
            value={from}
            style={{ fontSize: "0.85rem", padding: "4px 8px" }}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span style={{ fontSize: "0.8rem", color: "#6b7280" }}>إلى:</span>
          <input
            type="date"
            className="purchase-input"
            value={to}
            style={{ fontSize: "0.85rem", padding: "4px 8px" }}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(1);
            }}
          />
        </div>
        {(search || from || to) && (
          <button
            type="button"
            className="purchase-secondary-btn"
            style={{ padding: "4px 12px", fontSize: "0.8rem" }}
            onClick={() => {
              setSearch("");
              setFrom("");
              setTo("");
              setPage(1);
            }}
          >
            مسح الفلاتر
          </button>
        )}
      </div>

      <div className="purchase-groups-toolbar">
        <div className="purchase-groups-title">
          <span className="purchase-groups-title__badge">
            <ClipboardList size={18} />
          </span>
          <span>مجموعات الشراء</span>
          {groups.length > 0 && (
            <button
              type="button"
              className="purchase-secondary-btn"
              onClick={handleExportCSV}
              style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", minHeight: "32px", padding: "0 10px", marginRight: "12px" }}
              title="تصدير إلى ملف CSV / Excel"
            >
              <Download size={14} />
              <span>تصدير Excel/CSV</span>
            </button>
          )}
        </div>
        <div className="purchase-groups-tabs" role="tablist" aria-label="تصفية المجموعات">
          {PURCHASE_TABS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={tab === item.value}
              className={`purchase-groups-tab ${tab === item.value ? "active" : ""}`}
              onClick={() => changeTab(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <AsyncState
        loading={false}
        error={query.error}
        onRetry={() => query.refetch()}
        empty={false}
      >
        {query.isLoading ? (
          /* PUR-U08: 0-CLS Structural Skeleton Table */
          <div className="table-responsive" role="status" aria-label="جاري تحميل مجموعات الشراء">
            <table className="purchase-groups-table">
              <thead>
                <tr>
                  <th>رقم المجموعة</th>
                  <th>رقم فاتورة المورد</th>
                  <th>تاريخ الفاتورة</th>
                  <th>الحالة</th>
                  <th>البنود (مسجل / كلي)</th>
                  <th>الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {[1, 2, 3, 4, 5].map((rowIdx) => (
                  <tr key={rowIdx} style={{ height: "48px" }}>
                    {[90, 110, 85, 80, 60, 95].map((w, colIdx) => (
                      <td key={colIdx}>
                        <div
                          style={{
                            width: `${w}px`,
                            height: "14px",
                            background: "var(--border-color, #ede3da)",
                            opacity: 0.65
                          }}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : groups.length === 0 ? (
          /* PUR-U09: Rich Empty State with Contextual CTA */
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "10px",
              padding: "32px 16px",
              border: "1px dashed var(--border-color, #ede3da)",
              background: "var(--bg-input, #fdfbf7)",
              textAlign: "center"
            }}
          >
            <ClipboardList size={32} style={{ color: "var(--text-secondary, #8b7b6b)" }} />
            <strong style={{ fontSize: "14px", color: "var(--text-primary, #2b211b)" }}>
              لا توجد مجموعات شراء مطابقة للبحث أو التبويب الحالي
            </strong>
            <span style={{ fontSize: "12.5px", color: "var(--text-secondary, #8b7b6b)" }}>
              يمكنك تعديل معايير الفلترة أو البدء بإنشاء مسودة فاتورة مشتريات جديدة
            </span>
            <div style={{ display: "flex", gap: "8px", marginTop: "6px" }}>
              {(search || from || to) && (
                <button
                  type="button"
                  className="purchase-secondary-btn"
                  onClick={() => {
                    setSearch("");
                    setFrom("");
                    setTo("");
                    setPage(1);
                  }}
                >
                  إعادة ضبط الفلاتر
                </button>
              )}
              {onCreateNew && (
                <button
                  type="button"
                  className="purchase-primary-btn"
                  style={{ minHeight: "38px", padding: "0 18px", fontSize: "12.5px" }}
                  onClick={onCreateNew}
                >
                  + إنشاء مجموعة شراء جديدة
                </button>
              )}
            </div>
          </div>
        ) : (
        <div className="table-responsive">
          <table className="purchase-groups-table">
            <thead>
              <tr>
                <th>رقم المجموعة</th>
                <th>رقم فاتورة المورد</th>
                <th>تاريخ الفاتورة</th>
                <th>الحالة</th>
                <th>البنود (مسجل / كلي)</th>
                <th>الإجمالي</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <tr key={group.id} className="purchase-groups-row" onClick={() => onOpen?.(group.id)}>
                  <td>
                    <button
                      type="button"
                      className="purchase-groups-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen?.(group.id);
                      }}
                    >
                      {group.groupNo || "—"}
                    </button>
                  </td>
                  <td style={{ color: group.supplierInvoiceRef ? "inherit" : "#9ca3af" }}>
                    {group.supplierInvoiceRef || "—"}
                  </td>
                  <td>{formatDate(group.invoiceDate)}</td>
                  <td>
                    <span className={`purchase-status purchase-status--${group.status}`}>
                      {group.statusLabel}
                    </span>
                  </td>
                  <td>
                    {group.registeredCount} / {group.itemCount}
                  </td>
                  <td>
                    <Money value={group.subtotal} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </AsyncState>
      <ServerPagination
        meta={query.data?.pageMeta}
        onPageChange={setPage}
        disabled={query.isFetching}
        label="مجموعة"
      />
    </section>
  );
}
