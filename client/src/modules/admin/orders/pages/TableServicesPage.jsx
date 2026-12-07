import { useState, useCallback } from "react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { ServerPagination } from "@/shared/components";
import TableServiceRequestsList from "../components/TableServiceRequestsList";
import { useTableServiceRequests } from "../hooks/useTableServiceRequests";
import "../styles/TableServices.css";

export default function TableServicesPage() {
  const [tab, setTab] = useState("open");
  const [page, setPage] = useState(1);
  const [typeFilter, setTypeFilter] = useState("");
  const [tableSearch, setTableSearch] = useState("");
  const { services, loading, error, pendingId, changeStatus, cancelService, meta, summary } =
    useTableServiceRequests(tab, page, {
      type: typeFilter || undefined,
      tableNumber: tableSearch ? Number(tableSearch) : undefined
    });

  const handleOpenTab = useCallback(() => {
    setTab("open");
    setPage(1);
  }, []);

  const handleCompletedTab = useCallback(() => {
    setTab("completed");
    setPage(1);
  }, []);

  const urgentCalls = (tab === "open" ? services : []).filter(
    (s) => s.status === "OPEN" && (s.priority === "HIGH" || s.type === "CALL_WAITER")
  );

  return (
    <div className="table-services-page" dir="rtl">
      {urgentCalls.length > 0 && (
        <div className="table-services-floating-alert" role="alert">
          <span className="alert-pulse-dot" />
          <div className="alert-content">
            <strong>نداء خدمة عاجل!</strong>
            <span>
              يوجد {urgentCalls.length} نداء طاولة معلق بانتظار الاستجابة (طاولة{" "}
              {urgentCalls
                .map((r) => r.tableNumberSnapshot || r.tableNumber)
                .filter(Boolean)
                .slice(0, 6)
                .join("، ")}
              {urgentCalls.length > 6 ? "..." : ""})
            </span>
          </div>
        </div>
      )}

      <div className="table-services-header">
        <PageHeader title="خدمات ونداءات الطاولات" breadcrumbs={["الطلبات", "خدمات الطاولات"]} />
      </div>

      <div className="table-services-summary-strip" aria-label="ملخص خدمات الطاولات">
        <div className="summary-strip-item">
          <span>الطلبات النشطة:</span>
          <strong>{summary.open ?? services.length}</strong>
        </div>
        <div className="summary-strip-item">
          <span>النداءات العاجلة:</span>
          <strong>{summary.highPriority ?? urgentCalls.length}</strong>
        </div>
        <div className="summary-strip-item">
          <span>متوسط الاستجابة:</span>
          <strong>
            {summary.averageResponseSeconds !== null && summary.averageResponseSeconds !== undefined
              ? summary.averageResponseSeconds < 60
                ? `${summary.averageResponseSeconds} ثانية`
                : `${Math.round(summary.averageResponseSeconds / 60)} دقيقة`
              : "—"}
          </strong>
        </div>
      </div>

      {error && (
        <p role="alert" className="table-services-error">
          {error}
        </p>
      )}

      {loading && !services.length && (
        <div className="services-skeleton" aria-busy="true" aria-label="جاري تحميل طلبات الخدمات">
          {[0, 1, 2].map((i) => (
            <div key={i} className="service-card service-card--skeleton" />
          ))}
        </div>
      )}

      <div className="prep-tabs">
        <button
          className={tab === "open" ? "prep-tab active" : "prep-tab"}
          onClick={handleOpenTab}
        >
          الطلبات النشطة ({summary.open ?? services.length})
        </button>
        <button
          className={tab === "completed" ? "prep-tab active" : "prep-tab"}
          onClick={handleCompletedTab}
        >
          الطلبات المنتهية
        </button>
      </div>

      <div className="table-services-filters" role="search" aria-label="تصفية طلبات الخدمات">
        <select
          value={typeFilter}
          onChange={(e) => {
            setTypeFilter(e.target.value);
            setPage(1);
          }}
          aria-label="تصفية حسب نوع الخدمة"
        >
          <option value="">كل أنواع الخدمات</option>
          <option value="CALL_WAITER">مناداة جرسون</option>
          <option value="WATER_REQUEST">طلب مياه</option>
          <option value="PARTY_SURPRISE">تجهيز مفاجأة حفلة</option>
          <option value="BILL_REQUEST">طلب الحساب</option>
          <option value="REPORT_PROBLEM">ظهور مشكلة</option>
        </select>
        <input
          type="number"
          min="1"
          placeholder="بحث برقم الطاولة..."
          value={tableSearch}
          onChange={(e) => {
            setTableSearch(e.target.value);
            setPage(1);
          }}
          aria-label="بحث برقم الطاولة"
        />
      </div>

      <div className="table-services-content" style={{ minHeight: 240 }}>
        {/* TSV-C09: DRY Single List Component render with dynamic props */}
        <TableServiceRequestsList
          title={tab === "open" ? "الطلبات النشطة" : "الطلبات المنتهية"}
          services={services}
          finished={tab === "completed"}
          pendingId={pendingId}
          onStatusChange={changeStatus}
          onCancel={cancelService}
        />
      </div>

      <ServerPagination meta={meta} onPageChange={setPage} disabled={loading} label="خدمة" />
    </div>
  );
}
