import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RefreshCw, Search, CheckSquare, Eye, EyeOff, Power, PowerOff, Upload, Ban, CheckCircle2, Barcode } from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { can } from "@/modules/auth/permissions/permission";
import { useDebounce } from "@/shared/hooks/useDebounce";
import { AsyncState, Money, ServerPagination } from "@/shared/components";
import { useProductsScreen } from "../hooks/product.queries";
import { useBulkUpdateProducts, useImportCatalog, useToggleProductAvailability } from "../hooks/product.mutations";
import { ProductThumb } from "./MediaPicker";
import "./ProductsTable.css";

export default function ProductsTable({ onOpen, onOpenCreate }) {
  const permissions = useAuthStore((state) => state.permissions);
  const canManage = can(permissions, "products.manage");
  const [searchParams, setSearchParams] = useSearchParams();

  // PRD-U04: Two-way sync with URLSearchParams
  const searchFromUrl = searchParams.get("search") || "";
  const categoryFromUrl = searchParams.get("categoryId") || "";
  const statusFromUrl = searchParams.get("status") || "";
  const unavailableFromUrl = searchParams.get("unavailable") || "";
  const pageFromUrl = parseInt(searchParams.get("page") || "1", 10);

  const [search, setSearch] = useState(searchFromUrl);
  const [categoryId, setCategoryId] = useState(categoryFromUrl);
  const [status, setStatus] = useState(statusFromUrl);
  const [unavailableFilter, setUnavailableFilter] = useState(unavailableFromUrl);
  const [page, setPage] = useState(pageFromUrl > 0 ? pageFromUrl : 1);
  const [selectedIds, setSelectedIds] = useState([]);
  const [ioMessage, setIoMessage] = useState("");
  // PRD-U19: Resilient 7s Undo Toast on Archive
  const [undoToast, setUndoToast] = useState(null);
  const importInputRef = useRef(null);
  const searchInputRef = useRef(null);
  const debouncedSearch = useDebounce(search, 400);

  // PRD-U19: 7s countdown timer for undo toast
  useEffect(() => {
    if (!undoToast) return;
    if (undoToast.countdown <= 0) {
      setUndoToast(null);
      return;
    }
    const timer = setTimeout(() => {
      setUndoToast((prev) => (prev ? { ...prev, countdown: prev.countdown - 1 } : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [undoToast]);

  // Sync state to URLSearchParams
  useEffect(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (debouncedSearch) next.set("search", debouncedSearch);
      else next.delete("search");
      if (categoryId) next.set("categoryId", categoryId);
      else next.delete("categoryId");
      if (status) next.set("status", status);
      else next.delete("status");
      if (unavailableFilter) next.set("unavailable", unavailableFilter);
      else next.delete("unavailable");
      if (page > 1) next.set("page", String(page));
      else next.delete("page");
      return next;
    }, { replace: true });
  }, [debouncedSearch, categoryId, status, unavailableFilter, page, setSearchParams]);

  // PRD-U11 & PRD-U16: Hardware Barcode Scanner & ERP Keyboard Navigation (Alt+N, /, Esc)
  useEffect(() => {
    let buffer = "";
    let lastKeyTime = Date.now();

    const handleKeyDown = (e) => {
      // PRD-U16: Alt+N shortcut to open product creation
      if (e.altKey && (e.key === "n" || e.key === "N" || e.key === "ى")) {
        e.preventDefault();
        onOpenCreate?.();
        return;
      }

      // PRD-U16: Esc to clear search / cancel selection
      if (e.key === "Escape") {
        if (search || selectedIds.length > 0) {
          e.preventDefault();
          setSearch("");
          setSelectedIds([]);
          searchInputRef.current?.blur();
          return;
        }
      }

      // Don't intercept if user is typing in another input / textarea
      const target = e.target;
      const isInput = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

      // PRD-U16: / shortcut to focus search bar
      if (e.key === "/" && !isInput) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (isInput && target !== searchInputRef.current) return;

      const now = Date.now();
      if (now - lastKeyTime > 100) {
        buffer = "";
      }
      lastKeyTime = now;

      if (e.key === "Enter") {
        if (buffer.length >= 4) {
          e.preventDefault();
          setSearch(buffer);
          setPage(1);
          setIoMessage(`تم مسح الباركود بنجاح: ${buffer}`);
          buffer = "";
        }
      } else if (e.key.length === 1) {
        buffer += e.key;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onOpenCreate, search, selectedIds.length]);

  const query = useProductsScreen({
    page,
    limit: 10,
    search: debouncedSearch || undefined,
    categoryId: categoryId || undefined,
    status: status || undefined,
    unavailable: unavailableFilter || undefined,
  });

  const bulkUpdate = useBulkUpdateProducts({
    onSuccess: () => {
      setSelectedIds([]);
      query.refetch();
    },
  });

  const toggleAvailabilityMutation = useToggleProductAvailability({
    onSuccess: () => {
      query.refetch();
    },
  });

  const handleToggle86 = (product) => {
    if (!canManage || toggleAvailabilityMutation.isPending) return;
    toggleAvailabilityMutation.resetAttempt();
    toggleAvailabilityMutation.mutate({
      productId: String(product.id),
      isTemporarilyUnavailable: !product.isTemporarilyUnavailable,
      reason: !product.isTemporarilyUnavailable ? "نفاد مؤقت بالبار (86)" : null,
    });
  };

  const importCatalog = useImportCatalog({
    onSuccess: (res) => {
      setIoMessage(
        `تم استيراد ${res?.productsCreated ?? 0} منتج و ${res?.categoriesCreated ?? 0} قسم بنجاح`
      );
      query.refetch();
    },
    onError: (error) => {
      setIoMessage(error?.message || "تعذر استيراد الكتالوج — تأكد من مطابقة ملف JSON");
    },
  });

  const handleImportFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      setIoMessage("");
      const text = await file.text();
      const parsed = JSON.parse(text);
      importCatalog.resetAttempt();
      importCatalog.mutate({
        categories: Array.isArray(parsed.categories) ? parsed.categories : [],
        products: Array.isArray(parsed.products) ? parsed.products : [],
      });
    } catch (error) {
      setIoMessage(error?.message || "ملف JSON غير صالح للاستيراد");
    }
  };

  const data = query.data;
  const rows = data?.products || [];
  const categories = data?.filters?.categories || [];

  // PRD-C17: O(1) category lookup map instead of O(N*M) categories.find in table rows
  const categoryMap = useMemo(
    () => new Map(categories.map((item) => [String(item.id), item.name])),
    [categories]
  );

  const allPageIds = useMemo(() => rows.map((r) => String(r.id)), [rows]);
  const allSelectedOnPage =
    allPageIds.length > 0 && allPageIds.every((id) => selectedIds.includes(id));

  const toggleRow = (id) => {
    const strId = String(id);
    setSelectedIds((prev) =>
      prev.includes(strId) ? prev.filter((item) => item !== strId) : [...prev, strId]
    );
  };

  const toggleAllOnPage = () => {
    if (allSelectedOnPage) {
      setSelectedIds((prev) => prev.filter((id) => !allPageIds.includes(id)));
    } else {
      setSelectedIds((prev) => [...new Set([...prev, ...allPageIds])]);
    }
  };

  const runBulkPatch = (patch) => {
    if (!selectedIds.length || bulkUpdate.isPending) return;
    const targets = [...selectedIds];
    bulkUpdate.resetAttempt();
    bulkUpdate.mutate(
      { productIds: targets, ...patch },
      {
        onSuccess: () => {
          setSelectedIds([]);
          query.refetch();
          // PRD-U19: Trigger resilient 7-second undo toast on status inactivation / archive
          if (patch.status === "INACTIVE" || patch.isVisibleInMenu === false) {
            setUndoToast({
              message: `تم إيقاف/تعديل ${targets.length} منتج بنجاح`,
              productIds: targets,
              revertPatch: {
                ...(patch.status === "INACTIVE" ? { status: "ACTIVE" } : {}),
                ...(patch.isVisibleInMenu === false ? { isVisibleInMenu: true } : {})
              },
              countdown: 7
            });
          }
        }
      }
    );
  };

  const handleUndo = () => {
    if (!undoToast?.productIds?.length) return;
    const { productIds, revertPatch } = undoToast;
    setUndoToast(null);
    bulkUpdate.resetAttempt();
    bulkUpdate.mutate(
      { productIds, ...revertPatch },
      {
        onSuccess: () => {
          setIoMessage("تم التراجع بنجاح واستعادة حالة الأصناف");
          query.refetch();
        }
      }
    );
  };

  const renderPriceRange = (product) => {
    if (product.minPrice == null && product.maxPrice == null) {
      return <span className="products-cell-muted">—</span>;
    }
    if (product.minPrice === product.maxPrice) {
      return <Money value={product.minPrice} />;
    }
    return (
      <span className="products-price-range tabular-nums">
        <Money value={product.minPrice} /> — <Money value={product.maxPrice} />
      </span>
    );
  };

  return (
    <div className="products-table-card">
      {/* PRD-U01: SAP Fiori Analytical KPI Header Cards */}
      <div className="products-kpi-strip" role="region" aria-label="مؤشرات أداء المنتجات">
        <div className="products-kpi-tile">
          <span className="products-kpi-tile__label">إجمالي الأصناف</span>
          <strong className="products-kpi-tile__value tabular-nums">
            {data?.summary?.total ?? 0}
          </strong>
        </div>
        <div className="products-kpi-tile products-kpi-tile--active">
          <span className="products-kpi-tile__label">أصناف نشطة</span>
          <strong className="products-kpi-tile__value tabular-nums">
            {data?.summary?.active ?? 0}
          </strong>
        </div>
        <div className="products-kpi-tile products-kpi-tile--inactive">
          <span className="products-kpi-tile__label">أصناف موقوفة</span>
          <strong className="products-kpi-tile__value tabular-nums">
            {data?.summary?.inactive ?? 0}
          </strong>
        </div>
        <div className="products-kpi-tile products-kpi-tile--inactive">
          <span className="products-kpi-tile__label">أصناف موقوفة مؤقتاً (86)</span>
          <strong className="products-kpi-tile__value tabular-nums">
            {data?.summary?.unavailableInPage ?? 0}
          </strong>
        </div>
        <div className="products-kpi-tile">
          <span className="products-kpi-tile__label">المعروضة بالصفحة</span>
          <strong className="products-kpi-tile__value tabular-nums">
            {data?.summary?.visibleInPage ?? 0}
          </strong>
        </div>
        <div className="products-kpi-tile">
          <span className="products-kpi-tile__label">الأقسام النشطة</span>
          <strong className="products-kpi-tile__value tabular-nums">
            {data?.summary?.categoriesCount ?? categories.length}
          </strong>
        </div>
      </div>

      <div className="table-card-header">
        <div className="table-card-title">
          <span>قائمة المنتجات</span>
        </div>
        <div className="table-header-actions">
          <div className="search-input-wrapper" style={{ position: "relative" }}>
            <input
              ref={searchInputRef}
              className="table-search-input"
              placeholder="ابحث بالاسم أو الباركود (اضغط علامة / للبحث السريع)"
              title="اضغط علامة / للبحث السريع، أو Esc لإلغاء التركيز"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
            <Search size={17} className="table-search-icon" />
          </div>
          <select
            className="products-filter-select"
            aria-label="القسم"
            value={categoryId}
            onChange={(event) => {
              setCategoryId(event.target.value);
              setPage(1);
            }}
          >
            <option value="">كل الأقسام</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          <select
            className="products-filter-select"
            aria-label="الحالة"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">كل الحالات</option>
            <option value="ACTIVE">نشط</option>
            <option value="INACTIVE">موقوف نهائي</option>
          </select>
          <select
            className="products-filter-select"
            aria-label="الإتاحة الفورية"
            value={unavailableFilter}
            onChange={(event) => {
              setUnavailableFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">كل حالات الإتاحة</option>
            <option value="false">متاح للطلب</option>
            <option value="true">موقوف مؤقتاً (86)</option>
          </select>
          {canManage && (
            <>
              <input
                ref={importInputRef}
                type="file"
                accept="application/json,.json"
                style={{ display: "none" }}
                onChange={handleImportFile}
              />
              <button
                type="button"
                className="products-io-btn"
                disabled={importCatalog.isPending}
                onClick={() => importInputRef.current?.click()}
                title="استيراد كتالوج مجمع JSON"
              >
                <Upload size={15} />
                <span>{importCatalog.isPending ? "جاري الاستيراد..." : "استيراد مجمع"}</span>
              </button>
            </>
          )}
          <button
            type="button"
            className="refresh-icon-btn"
            aria-label="تحديث"
            onClick={() => query.refetch()}
          >
            <RefreshCw size={17} className={query.isFetching ? "is-spinning" : ""} />
          </button>
        </div>
      </div>

      {ioMessage && (
        <div className="products-io-banner" role="status">
          <span>{ioMessage}</span>
          <button type="button" onClick={() => setIoMessage("")} aria-label="إغلاق الرسالة">
            ×
          </button>
        </div>
      )}

      {/* PRD-U13: Floating Bulk Action Bar */}
      {canManage && selectedIds.length > 0 && (
        <div className="products-bulk-bar" role="region" aria-label="شريط العمليات المجمعة">
          <span className="products-bulk-bar__count tabular-nums">
            <CheckSquare size={16} />
            تم تحديد <strong>{selectedIds.length}</strong> منتج
          </span>
          <div className="products-bulk-bar__actions">
            <button
              type="button"
              className="products-bulk-btn"
              disabled={bulkUpdate.isPending}
              onClick={() => runBulkPatch({ status: "ACTIVE" })}
            >
              <Power size={14} />
              تفعيل المحدد
            </button>
            <button
              type="button"
              className="products-bulk-btn"
              disabled={bulkUpdate.isPending}
              onClick={() => runBulkPatch({ status: "INACTIVE" })}
            >
              <PowerOff size={14} />
              إيقاف المحدد
            </button>
            <button
              type="button"
              className="products-bulk-btn"
              disabled={bulkUpdate.isPending}
              onClick={() => runBulkPatch({ isVisibleInMenu: true })}
            >
              <Eye size={14} />
              إظهار بالمنيو
            </button>
            <button
              type="button"
              className="products-bulk-btn"
              disabled={bulkUpdate.isPending}
              onClick={() => runBulkPatch({ isVisibleInMenu: false })}
            >
              <EyeOff size={14} />
              إخفاء من المنيو
            </button>
            <button
              type="button"
              className="products-bulk-btn products-bulk-btn--ghost"
              disabled={bulkUpdate.isPending}
              onClick={() => setSelectedIds([])}
            >
              إلغاء التحديد
            </button>
          </div>
        </div>
      )}

      <AsyncState
        loading={query.isLoading}
        error={query.error}
        onRetry={query.refetch}
        empty={!query.isLoading && rows.length === 0}
        emptyText="لا توجد منتجات مطابقة للبحث — ابدأ بإضافة قسم جديد ثم أنشئ أول منتج من معالج الإنشاء السريع أو عبر الاستيراد المجمع (JSON)."
      >
        <div className="table-responsive">
          <table className="products-custom-table">
            <thead>
              <tr>
                {canManage && (
                  <th style={{ width: 42 }}>
                    <input
                      type="checkbox"
                      aria-label="تحديد كل منتجات الصفحة"
                      checked={allSelectedOnPage}
                      onChange={toggleAllOnPage}
                    />
                  </th>
                )}
                <th>الصورة</th>
                <th>المنتج والنمط</th>
                <th>الكود / الباركود</th>
                <th>القسم</th>
                <th>الأحجام وصحة الوصفة</th>
                <th>نطاق السعر</th>
                <th>الحالة</th>
                <th>الإتاحة (86)</th>
                <th>الظهور</th>
                <th>الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {query.isLoading ? (
                // PRD-U09: Zero-CLS Skeleton Rows
                Array.from({ length: 5 }).map((_, idx) => (
                  <tr key={`skeleton-${idx}`} className="skeleton-row">
                    {canManage && <td><div className="skeleton-box" style={{ width: 16 }} /></td>}
                    <td><div className="skeleton-box skeleton-box--thumb" /></td>
                    <td><div className="skeleton-box skeleton-box--text" /></td>
                    <td><div className="skeleton-box" style={{ width: 80 }} /></td>
                    <td><div className="skeleton-box" style={{ width: 70 }} /></td>
                    <td><div className="skeleton-box skeleton-box--badge" /></td>
                    <td><div className="skeleton-box" style={{ width: 60 }} /></td>
                    <td><div className="skeleton-box skeleton-box--badge" /></td>
                    <td><div className="skeleton-box skeleton-box--badge" /></td>
                    <td><div className="skeleton-box" style={{ width: 40 }} /></td>
                    <td><div className="skeleton-box" style={{ width: 40 }} /></td>
                  </tr>
                ))
              ) : (
                rows.map((product) => {
                  const isSelected = selectedIds.includes(String(product.id));
                  const is86 = Boolean(product.isTemporarilyUnavailable);
                  return (
                    <tr key={product.id} className={`${isSelected ? "is-row-selected" : ""} ${is86 ? "is-row-unavailable" : ""}`}>
                      {canManage && (
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`تحديد ${product.name}`}
                            checked={isSelected}
                            onChange={() => toggleRow(product.id)}
                          />
                        </td>
                      )}
                      <td>
                        <ProductThumb imageId={product.imageId} url={product.imageUrl} />
                      </td>
                      <td>
                        <div className="products-cell-name">
                          <strong>{product.name}</strong>
                          <small className="products-cell-archetype">
                            {product.archetypeLabel}
                          </small>
                        </div>
                      </td>
                      <td className="tabular-nums">
                        {product.barcode || product.sku ? (
                          <div className="products-cell-codes">
                            {product.sku && <span className="products-code-tag">SKU: {product.sku}</span>}
                            {product.barcode && (
                              <span className="products-code-tag">{product.barcode}</span>
                            )}
                          </div>
                        ) : (
                          <span className="products-cell-muted">—</span>
                        )}
                      </td>
                      <td>{categoryMap.get(String(product.categoryId)) || "—"}</td>
                      <td className="tabular-nums">
                        <div style={{ display: "grid", gap: 4, justifyItems: "center" }}>
                          <strong>{product.sizesCount ?? 0}</strong>
                          <span
                            className={`status-badge ${
                              is86
                                ? "withdrawn"
                                : product.stockHealth === "HEALTHY"
                                  ? "active"
                                  : "withdrawn"
                            }`}
                          >
                            {is86 ? "موقوف مؤقتاً (86)" : product.stockHealthLabel}
                          </span>
                        </div>
                      </td>
                      <td className="tabular-nums">{renderPriceRange(product)}</td>
                      <td>
                        <span
                          className={`status-badge ${
                            product.status === "ACTIVE" ? "active" : "withdrawn"
                          }`}
                        >
                          {product.statusLabel || (product.status === "ACTIVE" ? "نشط" : "موقوف")}
                        </span>
                      </td>
                      <td>
                        {/* PRD-U03: Rapid 1-Click 86'd Toggle Button */}
                        <button
                          type="button"
                          className={`btn-toggle-86 ${
                            is86 ? "btn-toggle-86--unavailable" : "btn-toggle-86--active"
                          }`}
                          title={is86 ? "اضغط لإعادة الإتاحة بالمنيو والكاشير" : "اضغط للإيقاف اللحظي لنفاد الصنف (86)"}
                          disabled={!canManage || toggleAvailabilityMutation.isPending}
                          onClick={() => handleToggle86(product)}
                        >
                          {is86 ? <Ban size={12} /> : <CheckCircle2 size={12} />}
                          <span>{is86 ? "نافذ (86)" : "متاح"}</span>
                        </button>
                      </td>
                      <td>{product.isVisibleInMenu ? "في المنيو" : "مخفي"}</td>
                      <td>
                        <button
                          type="button"
                          className="btn-open-details"
                          onClick={() => onOpen?.(String(product.id))}
                        >
                          فتح
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </AsyncState>
      <ServerPagination
        meta={data?.pageMeta}
        onPageChange={setPage}
        disabled={query.isFetching}
        label="منتج"
      />

      {/* PRD-U19: Resilient 7-Second Undo Toast */}
      {undoToast && (
        <div
          className="products-undo-toast"
          role="status"
          style={{
            position: "fixed",
            bottom: 24,
            left: "50%",
            transform: "translateX(-50%)",
            background: "#0f172a",
            color: "#fff",
            padding: "10px 18px",
            borderRadius: 0,
            display: "flex",
            alignItems: "center",
            gap: 16,
            boxShadow: "none",
            border: "1px solid #334155",
            zIndex: 9999
          }}
        >
          <span>{undoToast.message}</span>
          <button
            type="button"
            onClick={handleUndo}
            style={{
              background: "#d97706",
              color: "#fff",
              border: "none",
              padding: "4px 12px",
              fontWeight: 700,
              cursor: "pointer",
              borderRadius: 0
            }}
            className="tabular-nums"
          >
            تراجع ({undoToast.countdown}s)
          </button>
          <button
            type="button"
            onClick={() => setUndoToast(null)}
            style={{ background: "none", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: "1.1rem" }}
            aria-label="إغلاق التنبيه"
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
