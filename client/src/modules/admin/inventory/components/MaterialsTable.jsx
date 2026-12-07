import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Boxes,
  Download,
  Eye,
  Pencil,
  RefreshCw,
  Search,
  Trash2
} from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { can } from "@/modules/auth/permissions/permission";
import { useDebounce } from "@/shared/hooks/useDebounce";
import { useBarcodeScanner } from "@/shared/hooks/useBarcodeScanner";
import { AsyncState, Money, ServerPagination } from "@/shared/components";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import { useMaterialsScreen } from "../hooks/inventory.queries";
import DeleteMaterialDialog from "./DeleteMaterialDialog";
import MaterialsTableSkeleton from "./MaterialsTableSkeleton";
import "./MaterialsTable.css";

const formatDate = (value) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return date.toLocaleDateString("ar-EG");
};

// INV-C16: Timezone-safe date diff (Africa/Cairo / Local midnight)
const daysUntil = (value) => {
  if (!value) return null;
  const raw = String(value).slice(0, 10);
  const parts = raw.split("-");
  if (parts.length !== 3) return null;
  const targetMidnight = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((targetMidnight.getTime() - todayMidnight.getTime()) / 86400000);
};

function ExpiryCell({ value, expiryAlertDays }) {
  if (!value) return <span className="expiry-badge expiry-badge--none">بدون صلاحية</span>;
  const label = formatDate(value);
  const diff = daysUntil(value);
  const alertDays = Number(expiryAlertDays) > 0 ? Number(expiryAlertDays) : 30;
  if (diff !== null && diff < 0)
    return <span className="expiry-badge expiry-badge--expired">{label} (منتهية)</span>;
  if (diff !== null && diff <= alertDays)
    return (
      <span className="expiry-badge expiry-badge--soon">
        {label} ({diff === 0 ? "تنتهي اليوم" : `خلال ${diff} يوم`})
      </span>
    );
  return label;
}

// INV-U19: Semantic Stock Status Badge
function StockHealthBadge({ stockSmall, minStockSmall, maxStockSmall }) {
  const current = Number(stockSmall || 0);
  const min = Number(minStockSmall || 0);
  const max = maxStockSmall ? Number(maxStockSmall) : null;

  if (current <= 0) {
    return <span className="stock-health-badge out">نافد (0)</span>;
  }
  if (current <= min) {
    return <span className="stock-health-badge critical">مخزون حرج</span>;
  }
  if (max && current >= max) {
    return <span className="stock-health-badge over">فائض</span>;
  }
  return <span className="stock-health-badge optimal">مستوى آمن</span>;
}

function MaterialRow({
  row,
  index,
  canUpdate,
  canDelete,
  supplierName,
  unitName,
  smallUnitName,
  onOpen,
  onDelete,
  isHighlighted
}) {
  return (
    <tr style={{ background: isHighlighted ? "#fef3c7" : undefined }}>
      <td>{index}</td>
      <td className="material-name-cell">
        <div>{row.name}</div>
        {row.sku && <small style={{ color: "#6b7280", fontSize: "11px" }}>SKU: {row.sku}</small>}
      </td>
      <td>{unitName}</td>
      {/* INV-U18: Dual-Unit Representation */}
      <td className="stock-qty-cell">
        <div className="dual-unit-cell">
          <span className="dual-unit-large">
            {row.stockLarge ?? "0"} {unitName}
          </span>
          <span className="dual-unit-small">
            ({row.stockSmall ?? "0"} {smallUnitName})
          </span>
        </div>
      </td>
      <td>
        {row.lastPurchasePrice == null ? "—" : <Money value={row.lastPurchasePrice} />}
      </td>
      <td>{supplierName}</td>
      <td>
        <ExpiryCell value={row.nextExpiry} expiryAlertDays={row.expiryAlertDays} />
      </td>
      {/* INV-U19: Semantic Status */}
      <td>
        <StockHealthBadge
          stockSmall={row.stockSmall}
          minStockSmall={row.minStockSmall}
          maxStockSmall={row.maxStockSmall}
        />
      </td>
      {/* INV-U12: Unified Action Cluster */}
      <td className="actions-cell">
        <div className="row-actions-group">
          <button
            type="button"
            className="action-btn"
            aria-label={`عرض تفاصيل ${row.name}`}
            title="عرض كارت الصنف"
            onClick={onOpen}
          >
            <Eye size={15} />
          </button>
          {canUpdate && (
            <button
              type="button"
              className="action-btn"
              aria-label={`تعديل ${row.name}`}
              title="تعديل المادة"
              onClick={onOpen}
            >
              <Pencil size={15} />
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              className="action-btn btn-delete"
              aria-label={`حذف ${row.name}`}
              title="أرشفة / حذف"
              onClick={onDelete}
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

export default function MaterialsTable() {
  const navigate = useNavigate();
  const permissions = useAuthStore((state) => state.permissions);
  const searchInputRef = useRef(null);

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("ACTIVE");
  const [stockStatusFilter, setStockStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [highlightedId, setHighlightedId] = useState(null);

  const debouncedSearch = useDebounce(search, 400);

  const query = useMaterialsScreen({
    page,
    limit: 10,
    search: debouncedSearch || undefined,
    category: categoryFilter || undefined,
    status: statusFilter
  });

  const data = query.data;
  let rows = data?.materials || [];

  // Client-side quick filter for stock status (INV-U16, INV-U17)
  if (stockStatusFilter === "LOW_STOCK") {
    rows = rows.filter((r) => Number(r.stockSmall || 0) <= Number(r.minStockSmall || 0));
  } else if (stockStatusFilter === "EXPIRING") {
    rows = rows.filter((r) => {
      const diff = daysUntil(r.nextExpiry);
      return diff !== null && diff >= 0 && diff <= Number(r.expiryAlertDays || 30);
    });
  } else if (stockStatusFilter === "EXPIRED") {
    rows = rows.filter((r) => {
      const diff = daysUntil(r.nextExpiry);
      return diff !== null && diff < 0;
    });
  }

  // Realtime events (INV-F11 & INV-C17)
  useRealtimeRoom({
    scope: "materials:list",
    rooms: ["admin:inventory", "admin:orders"],
    enabled: rows.length > 0,
    onEvent: (event) => {
      const invEvents = [
        "material.created",
        "material.updated",
        "material.archived",
        "material.deleted",
        "material.prepared",
        "batch.created",
        "batch.expiryUpdated",
        "batch.prioritiesUpdated",
        "inventory.stockChanged"
      ];
      const orderEvents = ["order.created", "order.cancelled", "order.completed"];

      if (invEvents.includes(event?.type) || orderEvents.includes(event?.type)) {
        query.refetch();
      }
    }
  });

  // INV-U22: Barcode Scanner Listener
  useBarcodeScanner((scannedCode) => {
    // If a scanned code matches a barcode in the current dataset, highlight or navigate
    const matched = rows.find(
      (r) => r.barcode === scannedCode || r.sku === scannedCode || r.name.includes(scannedCode)
    );
    if (matched) {
      setHighlightedId(matched.id);
      setTimeout(() => setHighlightedId(null), 3000);
      navigate(`/admin/inventory/${matched.id}`);
    } else {
      setSearch(scannedCode);
    }
  });

  // Hotkey "/" or "Alt+F" for fast search focus (INV-U14)
  useEffect(() => {
    const onKey = (e) => {
      if ((e.key === "/" || (e.altKey && (e.key === "f" || e.key === "F"))) && !["INPUT", "TEXTAREA"].includes(e.target.tagName)) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const supplierNameOf = (row) =>
    data?.filters?.suppliers?.find((item) => String(item.id) === String(row.supplierId))?.name || "—";

  const unitNameOf = (row) =>
    data?.filters?.units?.find((item) => String(item.id) === String(row.largeUnitId))?.nameAr || "—";

  const smallUnitNameOf = (row) =>
    data?.filters?.units?.find((item) => String(item.id) === String(row.smallUnitId))?.nameAr || "—";

  // Export to Excel / CSV (INV-U11)
  const handleExportCsv = () => {
    if (!rows.length) return;
    const headers = ["المادة", "الوحدة الكبيرة", "الرصيد الكلي", "الوحدة الصغيرة", "آخر سعر شراء", "المورد"];
    const csvContent = [
      headers.join(","),
      ...rows.map((r) =>
        [
          `"${r.name}"`,
          `"${unitNameOf(r)}"`,
          r.stockSmall || 0,
          `"${smallUnitNameOf(r)}"`,
          r.lastPurchasePrice || 0,
          `"${supplierNameOf(r)}"`
        ].join(",")
      )
    ].join("\n");

    const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `inventory-materials-${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="materials-table-card">
      <div className="table-card-header">
        <div className="table-card-title">
          <div className="title-users-badge">
            <Boxes size={20} />
          </div>
          <span>بطاقة المواد الخام والأرصدة</span>
        </div>

        <div className="table-header-actions">
          <div className="search-input-wrapper">
            <input
              ref={searchInputRef}
              className="table-search-input"
              placeholder="ابحث باسم المادة أو الباركود (/)"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
            <Search size={16} className="table-search-icon" />
          </div>

          <button
            type="button"
            className="export-icon-btn"
            onClick={handleExportCsv}
            title="تصدير كارت الصنف لـ Excel"
          >
            <Download size={14} />
            <span>تصدير Excel</span>
          </button>

          {/* PUR-F18: 1-Click Reorder for Low Stock Materials */}
          <button
            type="button"
            className="export-icon-btn"
            style={{ color: "#d97706", borderColor: "#fde68a", background: "#fef3c7" }}
            onClick={() => {
              const lowStockItems = rows.filter((r) => Number(r.stockSmall || 0) < Number(r.minStockSmall || 0));
              navigate("/admin/purchases", { state: { prefilledLowStock: lowStockItems } });
            }}
            title="توليد فاتورة شراء بالنواقص بضغطة زر"
          >
            <span>⚡ شراء النواقص</span>
          </button>

          <button
            type="button"
            className="refresh-icon-btn"
            aria-label="تحديث"
            onClick={() => query.refetch()}
          >
            <RefreshCw size={15} className={query.isFetching ? "is-spinning" : ""} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* INV-U17: Interactive KPI Filter Chips */}
      <div className="table-card-summary">
        <button
          type="button"
          className={`kpi-chip ${!stockStatusFilter ? "active" : ""}`}
          onClick={() => setStockStatusFilter("")}
        >
          <span>إجمالي الأصناف:</span>
          <strong>{data?.summary?.materials ?? 0}</strong>
        </button>

        <button
          type="button"
          className={`kpi-chip warning ${stockStatusFilter === "LOW_STOCK" ? "active" : ""}`}
          onClick={() =>
            setStockStatusFilter(stockStatusFilter === "LOW_STOCK" ? "" : "LOW_STOCK")
          }
        >
          <span>نقص وعجز المخزون:</span>
          <strong>{data?.summary?.lowStock ?? "0"}</strong>
        </button>

        <button
          type="button"
          className={`kpi-chip warning ${stockStatusFilter === "EXPIRING" ? "active" : ""}`}
          onClick={() =>
            setStockStatusFilter(stockStatusFilter === "EXPIRING" ? "" : "EXPIRING")
          }
        >
          <span>قرب انتهاء الصلاحية:</span>
          <strong>{data?.summary?.expiring ?? "0"}</strong>
        </button>

        <button
          type="button"
          className={`kpi-chip danger ${stockStatusFilter === "EXPIRED" ? "active" : ""}`}
          onClick={() =>
            setStockStatusFilter(stockStatusFilter === "EXPIRED" ? "" : "EXPIRED")
          }
        >
          <span>منتهية الصلاحية:</span>
          <strong>{data?.summary?.expired ?? "0"}</strong>
        </button>
      </div>

      {/* INV-U16: Multi-Faceted Filter Bar */}
      <div className="materials-filter-bar" style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        <select
          className="filter-select"
          value={categoryFilter}
          onChange={(e) => {
            setCategoryFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="">كافة التصنيفات</option>
          <option value="BEVERAGE_INGREDIENT">خامات مشروبات</option>
          <option value="PACKAGING_DISPOSABLE">مواد تعبئة وتغليف</option>
          <option value="OPERATIONAL_SUPPLY">مهمات تشغيل</option>
          <option value="OTHER">أخرى</option>
        </select>
        <select
          className="filter-select"
          value={statusFilter}
          aria-label="حالة المادة"
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="ACTIVE">المواد النشطة</option>
          <option value="ARCHIVED">المواد المؤرشفة</option>
          <option value="ALL">الكل</option>
        </select>
      </div>

      {/* INV-U13: Zero Layout Shift Skeleton */}
      {query.isLoading ? (
        <MaterialsTableSkeleton rowsCount={10} />
      ) : (
        <AsyncState
          loading={false}
          error={query.error}
          onRetry={query.refetch}
          empty={rows.length === 0}
          emptyText="لا توجد مواد خام مطابقة للبحث أو الفلاتر المختارة"
        >
          <div className="table-responsive">
            <table className="custom-materials-table">
              <thead>
                <tr>
                  <th style={{ width: "35px" }}>م</th>
                  <th>المادة الخام</th>
                  <th>الوحدة الكبيرة</th>
                  <th>المخزون الكلي</th>
                  <th>آخر سعر شراء</th>
                  <th>المورد</th>
                  <th>أقرب صلاحية</th>
                  <th>حالة المخزون</th>
                  <th style={{ width: "110px" }}>الإجراءات</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <MaterialRow
                    key={row.id}
                    row={row}
                    index={(page - 1) * 10 + index + 1}
                    canUpdate={can(permissions, "inventory.manage")}
                    canDelete={can(permissions, "inventory.manage")}
                    supplierName={supplierNameOf(row)}
                    unitName={unitNameOf(row)}
                    smallUnitName={smallUnitNameOf(row)}
                    onOpen={() => navigate(`/admin/inventory/${row.id}`)}
                    onDelete={() => setDeleteTarget(row)}
                    isHighlighted={highlightedId === row.id}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </AsyncState>
      )}

      <ServerPagination
        meta={data?.pageMeta}
        onPageChange={setPage}
        disabled={query.isFetching}
        label="مادة"
      />

      {deleteTarget && (
        <DeleteMaterialDialog
          material={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDeleted={() => {
            setDeleteTarget(null);
            query.refetch();
          }}
        />
      )}
    </div>
  );
}
