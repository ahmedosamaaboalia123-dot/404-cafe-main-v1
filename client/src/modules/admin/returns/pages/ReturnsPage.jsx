import { useState } from "react";
import { useLocation } from "react-router-dom";
import { Ban, Eye, EyeOff, RotateCcw, X } from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { AsyncState, ConfirmAction, Money, PrintDocument, ServerPagination } from "@/shared/components";
import { can } from "@/modules/auth/permissions/permission";
import { useAuthStore } from "@/store/authStore";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import { returnsApi } from "../api/returns.api";
import { toReturnPrintData } from "../adapters/return.adapter";
import { useReturnDetails, useReturnsScreen } from "../hooks/return.queries";
import { useVoidPurchaseReturn } from "../hooks/return.mutations";
import CreateReturnForm from "../components/CreateReturnForm";
import { useDebounce } from "@/shared/hooks/useDebounce";
import Input from "@/shared/components/Input/Input";
import "./ReturnsPage.css";

const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("ar-EG");
};

const STATUS_TABS = [
  { value: "", label: "الكل" },
  { value: "RETURNED", label: "مكتمل" },
  { value: "DRAFT", label: "مسودة" },
  { value: "VOIDED", label: "ملغي (Void)" },
];

const statusLabelAr = (status) => {
  if (status === "VOIDED") return "ملغي";
  if (status === "DRAFT") return "مسودة";
  if (status === "PENDING_INSPECTION") return "قيد المعاينة";
  if (status === "REJECTED") return "مرفوض";
  return "مكتمل";
};

// RET-U09 & RET-07: Formal Vendor Debit / Purchase Return & Gate Pass Print Document (RTV + Gate Pass)
function renderReturnSheet(data = {}) {
  const items = data.items || [];
  const totals = data.totals || {};
  const supplierName = data.supplier?.name || items[0]?.supplier?.name || "غير محدد";
  const returnDate = data.dates?.returnDate ?? data.returnDate ?? data.date;
  const gatePassNo = data.gatePassNo || (data.number ? `GP-${data.number}` : "—");
  return (
    <div className="return-print-sheet" dir="rtl">
      <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "2px solid #111827", paddingBottom: "8px", marginBottom: "12px" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: "18px" }}>مقهى 404 — إشعار مدين ومرتجع مشتريات (RTV) وإذن خروج مخزن (Gate Pass)</h2>
          <p style={{ margin: "2px 0 0", fontSize: "12px", color: "#4b5563" }}>
            Return to Vendor & Warehouse Exit Gate Pass / مستند إرجاع خامات للمورد وإذن تصريح بوابة
          </p>
        </div>
        <div style={{ textAlign: "left", fontSize: "12px", direction: "ltr" }}>
          <strong>RTV Ref:</strong> {data.number || "—"}<br />
          <strong>Gate Pass:</strong> {gatePassNo}<br />
          <strong>Status:</strong> {statusLabelAr(data.status)}<br />
          <strong>Date:</strong> {formatDate(returnDate)}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "8px", padding: "8px 12px", background: "#f9fafb", border: "1px solid #d1d5db", fontSize: "12px", marginBottom: "12px" }}>
        <div><strong>اسم المورد:</strong> {supplierName}</div>
        <div><strong>تاريخ المرتجع:</strong> {formatDate(returnDate)}</div>
        <div><strong>عدد البنود:</strong> {totals.itemCount ?? items.length}</div>
        <div><strong>إشعار المورد (Credit Note):</strong> {data.vendorCreditNoteRef || "—"}</div>
        <div><strong>رقم موافقة الإرجاع (RMA):</strong> {data.rmaNumber || "—"}</div>
        <div><strong>تصريح البوابة (Gate Pass):</strong> {gatePassNo}</div>
      </div>

      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>المادة الخام</th>
            <th>رقم الدفعة</th>
            <th>الكمية (كبيرة)</th>
            <th>تكلفة الوحدة</th>
            <th>الإجمالي</th>
            <th>تصنيف وتفاصيل السبب</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => (
            <tr key={item.id || idx}>
              <td>{idx + 1}</td>
              <td>{item.material?.name || "—"}</td>
              <td>{item.batch?.batchNumber || "—"}</td>
              <td>{item.quantityLarge}</td>
              <td>{item.unitCost}</td>
              <td>{item.totalValue}</td>
              <td>{item.reason || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: "18px", fontSize: "13px", fontWeight: 700, margin: "12px 0", flexWrap: "wrap" }}>
        <span>إجمالي القيمة المخزنية: {totals.totalInventoryValue ?? "0"} ج.م</span>
        {Number(totals.restockingFee || data.restockingFee || 0) > 0 && (
          <span>رسوم إعادة التخزين: {totals.restockingFee ?? data.restockingFee} ج.م</span>
        )}
        <span>صافي القيمة المستردة: {totals.netRefundValue ?? data.netRefundValue ?? totals.totalInventoryValue ?? "0"} ج.م</span>
      </div>

      {data.notes ? <p style={{ fontSize: "12px" }}><strong>ملاحظات:</strong> {data.notes}</p> : null}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "16px", marginTop: "28px", paddingTop: "12px", borderTop: "1px dashed #9ca3af", fontSize: "12px", textAlign: "center" }}>
        <div>
          <strong>توقيع أمين المخزن</strong>
          <br /><br />
          <span>............................</span>
        </div>
        <div>
          <strong>توقيع مندوب المورد بالاستلام</strong>
          <br /><br />
          <span>............................</span>
        </div>
        <div>
          <strong>اعتماد المحاسب / الإدارة</strong>
          <br /><br />
          <span>............................</span>
        </div>
      </div>
    </div>
  );
}

function ReturnDetails({ id, canVoid, onVoided }) {
  const query = useReturnDetails(id);
  const voidMutation = useVoidPurchaseReturn({
    onSuccess: () => {
      query.refetch();
      onVoided?.();
    },
  });
  const header = query.data?.return;
  const items = query.data?.items || [];
  return (
    <AsyncState
      loading={query.isLoading}
      error={query.error}
      onRetry={query.refetch}
      empty={!query.isLoading && items.length === 0}
      emptyText="لا توجد بنود في هذا المرتجع"
    >
      <div className="returns-table-wrapper">
        <table className="returns-table">
          <thead>
            <tr>
              <th>المادة</th>
              <th>الدفعة</th>
              <th>الكمية (كبيرة)</th>
              <th>تكلفة الوحدة</th>
              <th>الإجمالي</th>
              <th>تصنيف السبب</th>
              <th>السبب</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>{item.material?.name || "—"}</td>
                <td className="returns-num-cell">{item.batch?.batchNumber || "—"}</td>
                <td className="returns-num-cell">{item.quantityLarge}</td>
                <td className="returns-num-cell"><Money value={item.unitCost} /></td>
                <td className="returns-num-cell"><Money value={item.totalValue} /></td>
                <td>{item.reasonCode || "OTHER"}</td>
                <td>{item.reason || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", marginTop: "10px" }}>
        <div>
          {(header?.vendorCreditNoteRef || header?.rmaNumber) && (
            <p className="returns-details-notes" style={{ fontWeight: 700, color: "#2b211b" }}>
              {header.vendorCreditNoteRef ? `رقم إشعار الخصم (Credit Note): ${header.vendorCreditNoteRef} ` : ""}
              {header.rmaNumber ? `| رقم موافقة المورد (RMA): ${header.rmaNumber}` : ""}
            </p>
          )}
          {header?.notes ? <p className="returns-details-notes">ملاحظات: {header.notes}</p> : null}
          {header?.status === "VOIDED" && (
            <p className="returns-details-notes" style={{ color: "#b91c1c", fontWeight: 700 }}>
              تم إلغاء هذا المرتجع محاسبياً (Void) {header.voidReason ? `— السبب: ${header.voidReason}` : ""}
            </p>
          )}
        </div>
        {/* RET-U11: Void Action Button */}
        {canVoid && header && header.status !== "VOIDED" && (
          <ConfirmAction
            danger
            title="إلغاء المرتجع محاسبياً (Void)"
            message={`سيتم وسم إذن المرتجع رقم ${header.returnNo || ""} بحالة (ملغي - VOIDED) مع استعادة المخزون وعكس الأثر المالي بالكامل.`}
            confirmLabel="تأكيد الإلغاء (Void)"
            pending={voidMutation.isPending}
            onConfirm={async () => {
              try {
                await voidMutation.mutateAsync({
                  id: header.id,
                  expectedVersion: header.version,
                  reason: "إلغاء إداري للمرتجع"
                });
              } catch {
                // Rendered cleanly via voidMutation.error below
              }
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
              <Ban size={14} />
              <span>إلغاء المرتجع (Void)</span>
            </span>
          </ConfirmAction>
        )}
      </div>
      {voidMutation.isError && (
        <p className="returns-details-notes" role="alert" style={{ color: "#b91c1c", fontWeight: 700, marginTop: "8px" }}>
          {voidMutation.error?.message || "تعذر إلغاء المرتجع"}
        </p>
      )}
    </AsyncState>
  );
}

export default function ReturnsPage() {
  const location = useLocation();
  const prefilledReturnItem = location.state?.prefilledReturnItem || null;
  const permissions = useAuthStore((state) => state.permissions);
  const canCreate = can(permissions, "purchase-returns.create");
  // RET-U05: Keep returns log table Above the Fold by separating Create Form into a dedicated view tab
  const [activeView, setActiveView] = useState(prefilledReturnItem ? "create" : "list");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState(null);
  const [supplierSearch, setSupplierSearch] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSupplier = useDebounce(supplierSearch, 350);
  const debouncedSearch = useDebounce(searchQuery, 350);
  const screen = useReturnsScreen({
    page,
    limit: 10,
    status: statusFilter || undefined,
    supplierSearch: debouncedSupplier.trim() || undefined,
    search: debouncedSearch.trim() || undefined,
  });
  const rows = screen.data?.returns || [];
  const summary = screen.data?.summary || { count: 0, totalItemsCount: 0, totalInventoryValue: "0", netRefundValue: "0" };

  useRealtimeRoom({
    scope: "returns:list",
    rooms: ["admin:purchases", "admin:purchase-returns"],
    enabled: true,
    onEvent: () => screen.refetch(),
  });

  return (
    <div className="returns-page">
      <PageHeader title="مرتجعات المشتريات" breadcrumbs={["الرئيسية", "مرتجعات المشتريات"]} icon={RotateCcw} />
      <div className="returns-page-container">
        {/* RET-U05: View Switcher Tabs so the Returns Table stays Above the Fold */}
        <div className="returns-view-tabs" role="tablist" aria-label="أقسام مرتجعات المشتريات">
          <button
            type="button"
            role="tab"
            aria-selected={activeView === "list"}
            className={`returns-view-tab ${activeView === "list" ? "active" : ""}`}
            onClick={() => setActiveView("list")}
          >
            سجل المرتجعات ({summary.count ?? 0})
          </button>
          {canCreate && (
            <button
              type="button"
              role="tab"
              aria-selected={activeView === "create"}
              className={`returns-view-tab ${activeView === "create" ? "active" : ""}`}
              onClick={() => setActiveView("create")}
            >
              + إنشاء مرتجع مشتريات جديد
            </button>
          )}
        </div>

        {activeView === "create" && canCreate ? (
          <section className="returns-card" aria-label="إنشاء مرتجع">
            <CreateReturnForm
              key={prefilledReturnItem?.batchId || "normal"}
              prefilledItem={prefilledReturnItem}
              onCreated={() => {
                screen.refetch();
                setActiveView("list");
              }}
            />
          </section>
        ) : (
          <section className="returns-card" aria-label="سجل المرتجعات">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
              <h2 className="returns-card__title">سجل مرتجعات المشتريات</h2>
              {/* RET-U12: Instant Status Filter Tabs */}
              <div className="returns-status-tabs" role="tablist" aria-label="تصفية حالات المرتجع">
                {STATUS_TABS.map((tab) => (
                  <button
                    key={tab.value || "all"}
                    type="button"
                    role="tab"
                    aria-selected={statusFilter === tab.value}
                    className={`returns-status-tab ${statusFilter === tab.value ? "active" : ""}`}
                    onClick={() => {
                      setStatusFilter(tab.value);
                      setPage(1);
                      setExpandedId(null);
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" }}>
              <Input
                label="بحث برقم المرتجع / الخامة / الدفعة"
                aria-label="بحث برقم المرتجع أو الخامة أو الدفعة"
                name="return-general-search"
                placeholder="مثال: RET-000001 أو اسم الخامة أو رقم الدفعة"
                value={searchQuery}
                onChange={(event) => {
                  setSearchQuery(event.target.value);
                  setPage(1);
                  setExpandedId(null);
                }}
              />
              <Input
                label="بحث عن المورد"
                aria-label="بحث عن المورد"
                name="return-supplier-search"
                placeholder="اكتب اسم المورد"
                value={supplierSearch}
                onChange={(event) => {
                  setSupplierSearch(event.target.value);
                  setPage(1);
                  setExpandedId(null);
                }}
              />
            </div>

            {/* RET-11: Top KPI Metrics Bar */}
            <div className="returns-summary">
              <div className="returns-summary__item">
                <span>إجمالي أذون المرتجعات</span>
                <strong>{summary.count ?? 0}</strong>
              </div>
              <div className="returns-summary__item">
                <span>إجمالي القيمة المخزنية</span>
                <strong><Money value={summary.totalInventoryValue ?? "0"} /></strong>
              </div>
              <div className="returns-summary__item">
                <span>صافي القيمة المستردة</span>
                <strong><Money value={summary.netRefundValue ?? summary.totalInventoryValue ?? "0"} /></strong>
              </div>
              <div className="returns-summary__item">
                <span>إجمالي البنود المرتجعة</span>
                <strong>{summary.totalItemsCount ?? rows.reduce((acc, r) => acc + (Number(r.itemCount) || 0), 0)}</strong>
              </div>
            </div>

            <AsyncState
              loading={screen.isLoading}
              error={screen.error}
              onRetry={screen.refetch}
              empty={!screen.isLoading && rows.length === 0}
              emptyText="لا توجد مرتجعات مطابقة"
            >
              <div className="returns-table-wrapper">
                <table className="returns-table">
                  <thead>
                    <tr>
                      <th>رقم المرتجع</th>
                      <th>المورد</th>
                      <th>التاريخ</th>
                      <th>الحالة</th>
                      <th>البنود</th>
                      <th>القيمة المخزنية</th>
                      <th>صافي المسترد</th>
                      <th>التسوية</th>
                      <th>التفاصيل</th>
                      <th>طباعة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const expanded = expandedId === row.id;
                      const statusClass =
                        row.status === "VOIDED"
                          ? "returns-status-badge--voided"
                          : row.status === "DRAFT"
                            ? "returns-status-badge--draft"
                            : "returns-status-badge--returned";
                      return (
                        <tr key={row.id} className={expanded ? "is-selected" : ""}>
                          <td className="returns-num-cell">{row.returnNo || "—"}</td>
                          <td>{row.supplier?.name || "—"}</td>
                          <td className="returns-num-cell">{formatDate(row.returnDate)}</td>
                          <td>
                            <span className={`returns-status-badge ${statusClass}`}>
                              {statusLabelAr(row.status)}
                            </span>
                          </td>
                          <td className="returns-num-cell">{row.itemCount}</td>
                          <td className="returns-num-cell"><Money value={row.totalInventoryValue} /></td>
                          <td className="returns-num-cell"><Money value={row.netRefundValue ?? row.totalInventoryValue} /></td>
                          <td>
                            {row.settlementType === "CASH_REFUND"
                              ? "استرداد مالي"
                              : row.settlementType === "NONE"
                                ? "خصم مخزني"
                                : "خصم مديونية"}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="returns-row-btn"
                              aria-expanded={expanded}
                              onClick={() => setExpandedId(expanded ? null : row.id)}
                            >
                              {expanded ? <EyeOff size={15} /> : <Eye size={15} />} {expanded ? "إخفاء" : "التفاصيل"}
                            </button>
                          </td>
                          <td>
                            <PrintDocument
                              title={`مرتجع مشتريات ${row.returnNo || row.id}`}
                              buttonLabel="طباعة RTV"
                              loadPrintData={async () => toReturnPrintData(await returnsApi.printData(row.id))}
                              render={renderReturnSheet}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {/* RET-U04: Dedicated Master-Detail Panel outside tbody to prevent inline row expansion layout shift (0-CLS) */}
              {expandedId && (
                <div className="returns-detail-panel" role="region" aria-label="تفاصيل إذن المرتجع المحدد">
                  <div className="returns-detail-panel__header">
                    <strong>
                      تفاصيل إذن المرتجع:{" "}
                      {rows.find((r) => r.id === expandedId)?.returnNo || expandedId}
                    </strong>
                    <button
                      type="button"
                      className="returns-row-btn"
                      onClick={() => setExpandedId(null)}
                      aria-label="إغلاق تفاصيل المرتجع"
                    >
                      <X size={14} /> إغلاق التفاصيل
                    </button>
                  </div>
                  <ReturnDetails
                    id={expandedId}
                    canVoid={canCreate}
                    onVoided={() => screen.refetch()}
                  />
                </div>
              )}
            </AsyncState>
            <ServerPagination
              meta={screen.data?.pageMeta}
              onPageChange={(next) => { setExpandedId(null); setPage(next); }}
              disabled={screen.isFetching}
              label="مرتجع"
            />
          </section>
        )}
      </div>
    </div>
  );
}
