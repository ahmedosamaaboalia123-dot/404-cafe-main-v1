import { useMemo, useState } from "react";
import { useAuthStore } from "@/store/authStore";
import { can } from "@/modules/auth/permissions/permission";
import { isConflict } from "@/api/apiError";
import { AsyncState, ConfirmAction, ConflictDialog, Money, ServerPagination } from "@/shared/components";
import { useCentralAddons } from "../hooks/product.queries";
import { useCreateCentralAddon, useDeleteProductAddon, useUpdateProductAddon } from "../hooks/product.mutations";
import { addonFormSchema, addonUpdateSchema, firstProductFormError } from "../schemas/product.schema";
import "./CentralAddonsManager.css";

function CentralAddonRow({ addon, categoryMap, canManage, onReload }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    name: addon.name || "",
    sellingPrice: String(addon.sellingPrice ?? ""),
    notes: addon.notes || "",
    scope: addon.scope || "GLOBAL",
    categoryId: addon.categoryId ? String(addon.categoryId) : "",
  });
  const [error, setError] = useState("");
  const updateAddon = useUpdateProductAddon(null);
  const deleteAddon = useDeleteProductAddon(null, {
    onSuccess: () => onReload?.(),
  });

  const handleDelete = () =>
    new Promise((resolve, reject) => {
      deleteAddon.resetAttempt();
      deleteAddon.mutate(
        { addonId: String(addon.id) },
        {
          onSuccess: () => resolve(),
          onError: () => reject(),
        }
      );
    });

  const toggleActive = () => {
    updateAddon.resetAttempt();
    updateAddon.mutate(
      {
        addonId: String(addon.id),
        isActive: !addon.isActive,
        expectedVersion: Number(addon.version ?? 0),
      },
      { onSuccess: () => onReload?.() }
    );
  };

  const submitEdit = (event) => {
    event.preventDefault();
    updateAddon.resetAttempt();
    setError("");
    const parsed = addonUpdateSchema.safeParse({
      name: form.name.trim(),
      sellingPrice: String(form.sellingPrice).trim(),
      notes: form.notes.trim() ? form.notes.trim() : undefined,
      scope: form.scope,
      categoryId: form.scope === "CATEGORY" && form.categoryId ? String(form.categoryId) : null,
      expectedVersion: Number(addon.version ?? 0),
    });
    if (!parsed.success) {
      setError(firstProductFormError(parsed));
      return;
    }
    updateAddon.mutate(
      { addonId: String(addon.id), ...parsed.data },
      {
        onSuccess: () => {
          setEditing(false);
          onReload?.();
        },
      }
    );
  };

  const conflict = updateAddon.isError && isConflict(updateAddon.error);

  return (
    <>
      <tr className="addon-tr">
        <td>
          <strong className="addon-title-text">{addon.name}</strong>
        </td>
        <td>
          <span className={`scope-badge ${addon.scope === "GLOBAL" ? "scope-badge-global" : "scope-badge-category"}`}>
            {addon.scope === "GLOBAL" ? "عام لجميع الأصناف" : "مرتبط بقسم"}
          </span>
        </td>
        <td>
          {addon.scope === "CATEGORY"
            ? categoryMap.get(String(addon.categoryId)) || "—"
            : "الكتالوج بالكامل"}
        </td>
        <td className="tabular-nums">
          <Money value={addon.sellingPrice} />
        </td>
        <td>
          <span className="desc-text">{addon.notes || "—"}</span>
        </td>
        <td>
          <span className={`addon-status-badge ${addon.isActive ? "status-active" : "status-archived"}`}>
            {addon.isActive ? "نشط" : "موقوف"}
          </span>
        </td>
        {canManage && (
          <td>
            <div className="addon-row-actions">
              <button
                type="button"
                className="addon-action-btn btn-secondary"
                onClick={() => setEditing((v) => !v)}
              >
                {editing ? "إلغاء" : "تعديل"}
              </button>
              <button
                type="button"
                className="addon-action-btn btn-secondary"
                disabled={updateAddon.isPending}
                onClick={toggleActive}
              >
                {addon.isActive ? "إيقاف" : "تفعيل"}
              </button>
              <ConfirmAction
                danger
                title="حذف الإضافة"
                message={`هل أنت متأكد من حذف الإضافة «${addon.name}»؟`}
                confirmLabel="حذف"
                cancelLabel="إلغاء"
                pending={deleteAddon.isPending}
                onConfirm={handleDelete}
              >
                حذف
              </ConfirmAction>
            </div>
          </td>
        )}
      </tr>
      {editing && (
        <tr className="addon-edit-subrow">
          <td colSpan={canManage ? 7 : 6}>
            <form className="addon-inline-edit-form" onSubmit={submitEdit}>
              <div className="inline-edit-row">
                <input
                  aria-label="اسم الإضافة"
                  placeholder="اسم الإضافة"
                  value={form.name}
                  disabled={updateAddon.isPending}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
                <input
                  aria-label="سعر الإضافة"
                  placeholder="سعر البيع"
                  inputMode="decimal"
                  className="tabular-nums"
                  value={form.sellingPrice}
                  disabled={updateAddon.isPending}
                  onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })}
                />
                <input
                  aria-label="ملاحظات الإضافة"
                  placeholder="ملاحظات"
                  value={form.notes}
                  disabled={updateAddon.isPending}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
                <button type="submit" className="addons-submit-btn" disabled={updateAddon.isPending}>
                  {updateAddon.isPending ? "حفظ..." : "حفظ التعديل"}
                </button>
              </div>
              {(error || (updateAddon.isError && !conflict) || deleteAddon.isError) && (
                <p className="addons-inline-error" role="alert">
                  {error || updateAddon.error?.message || deleteAddon.error?.message || "تعذر تنفيذ العملية"}
                </p>
              )}
            </form>
          </td>
        </tr>
      )}
      <ConflictDialog
        open={conflict}
        onClose={updateAddon.resetAttempt}
        onReload={async () => {
          updateAddon.resetAttempt();
          await onReload?.();
        }}
        pending={false}
      />
    </>
  );
}

export default function CentralAddonsManager() {
  const permissions = useAuthStore((state) => state.permissions);
  const canManage = can(permissions, "products.manage");

  const [scopeFilter, setScopeFilter] = useState("");
  const [page, setPage] = useState(1);
  const [form, setForm] = useState({
    name: "",
    sellingPrice: "",
    scope: "GLOBAL",
    categoryId: "",
    notes: "",
  });
  const [formError, setFormError] = useState("");

  const query = useCentralAddons({
    page,
    limit: 20,
    scope: scopeFilter || undefined,
  });

  const createAddon = useCreateCentralAddon({
    onSuccess: () => {
      setForm({ name: "", sellingPrice: "", scope: "GLOBAL", categoryId: "", notes: "" });
      query.refetch();
    },
  });

  const addons = query.data?.addons || [];
  const categories = query.data?.categories || [];
  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [String(c.id), c.name])),
    [categories]
  );

  const globalCount = useMemo(() => addons.filter((a) => a.scope === "GLOBAL").length, [addons]);
  const categoryCount = useMemo(() => addons.filter((a) => a.scope === "CATEGORY").length, [addons]);

  const submitCreate = (event) => {
    event.preventDefault();
    createAddon.resetAttempt();
    setFormError("");
    if (form.scope === "CATEGORY" && !form.categoryId) {
      setFormError("يرجى اختيار القسم للإضافة المرتبطة بقسم");
      return;
    }
    const parsed = addonFormSchema.safeParse({
      scope: form.scope,
      categoryId: form.scope === "CATEGORY" ? String(form.categoryId) : null,
      name: form.name.trim(),
      sellingPrice: String(form.sellingPrice).trim(),
      notes: form.notes.trim() ? form.notes.trim() : undefined,
      isActive: true,
      sortOrder: 0,
    });
    if (!parsed.success) {
      setFormError(firstProductFormError(parsed));
      return;
    }
    createAddon.mutate(parsed.data);
  };

  return (
    <div className="addons-split-workspace">
      {/* Right Sidebar Column (320px) */}
      <aside className="addons-sidebar-panel">
        {canManage && (
          <section className="addons-panel-card">
            <div className="addons-card-header">
              <span className="addons-card-title">إضافة مركزية جديدة</span>
              <span className="addons-badge-sub">إدخال موحد</span>
            </div>
            <p className="sidebar-desc-text">
              تطبق الإضافات المركزية بشكل تلقائي على المنيو (عامة أو حسب القسم المحدد) لمنع تكرار الإدخال لكل صنف.
            </p>
            <form className="addons-sidebar-form" onSubmit={submitCreate}>
              <label className="addons-field-label">
                <span className="label-required">اسم الإضافة *</span>
                <input
                  className="addons-text-input"
                  placeholder="مثال: حليب شوفان / سيرب كراميل"
                  value={form.name}
                  disabled={createAddon.isPending}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>

              <label className="addons-field-label">
                <span className="label-required">سعر البيع (ج.م) *</span>
                <input
                  className="addons-text-input tabular-nums"
                  placeholder="مثال: 15.00"
                  inputMode="decimal"
                  value={form.sellingPrice}
                  disabled={createAddon.isPending}
                  onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })}
                />
              </label>

              <label className="addons-field-label">
                <span>نطاق التطبيق</span>
                <select
                  className="addons-select-input"
                  value={form.scope}
                  disabled={createAddon.isPending}
                  onChange={(e) => setForm({ ...form, scope: e.target.value })}
                >
                  <option value="GLOBAL">عامة لجميع أصناف المنيو (GLOBAL)</option>
                  <option value="CATEGORY">مرتبطة بقسم محدد (CATEGORY)</option>
                </select>
              </label>

              {form.scope === "CATEGORY" && (
                <label className="addons-field-label">
                  <span className="label-required">القسم المستهدف *</span>
                  <select
                    className="addons-select-input"
                    value={form.categoryId}
                    disabled={createAddon.isPending}
                    onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                  >
                    <option value="">اختر القسم المستهدف</option>
                    {categories
                      .filter((c) => c.isActive !== false)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </label>
              )}

              <label className="addons-field-label">
                <span>ملاحظات (اختياري)</span>
                <input
                  className="addons-text-input"
                  placeholder="ملاحظات توضيحية..."
                  value={form.notes}
                  disabled={createAddon.isPending}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </label>

              {(formError || createAddon.isError) && (
                <p className="addons-inline-error" role="alert">
                  {formError || createAddon.error?.message || "تعذر إنشاء الإضافة المركزية"}
                </p>
              )}

              <button type="submit" className="addons-submit-btn" disabled={createAddon.isPending}>
                {createAddon.isPending ? "جاري الحفظ..." : "حفظ الإضافة المركزية"}
              </button>
            </form>
          </section>
        )}

        {/* Stats Card */}
        <section className="addons-panel-card">
          <div className="addons-card-header">
            <span className="addons-card-title">إحصائيات الإضافات</span>
          </div>
          <div className="addons-stats-list">
            <div className="addons-stat-row">
              <span className="stat-label">المعروض بالصفحة</span>
              <span className="stat-val">{addons.length}</span>
            </div>
            <div className="addons-stat-row">
              <span className="stat-label">إضافات عامة (GLOBAL)</span>
              <span className="stat-val">{globalCount}</span>
            </div>
            <div className="addons-stat-row">
              <span className="stat-label">مرتبطة بأقسام (CATEGORY)</span>
              <span className="stat-val">{categoryCount}</span>
            </div>
            {query.data?.pageMeta?.total !== undefined && (
              <div className="addons-stat-row">
                <span className="stat-label">إجمالي السجلات</span>
                <span className="stat-val">{query.data.pageMeta.total}</span>
              </div>
            )}
          </div>
        </section>
      </aside>

      {/* Main Workspace Column (1fr) */}
      <div className="addons-main-workspace">
        <section className="addons-panel-card addons-table-card">
          <div className="addons-card-header addons-table-header">
            <div className="table-header-title-box">
              <span className="addons-card-title">قائمة الإضافات المركزية</span>
              <span className="addons-count-pill tabular-nums">
                {query.data?.pageMeta?.total ?? addons.length} إضافة
              </span>
            </div>

            <div className="table-header-filter-box">
              <span className="filter-caption">تصفية النطاق:</span>
              <select
                className="filter-select"
                aria-label="تصفية النطاق"
                value={scopeFilter}
                onChange={(e) => {
                  setScopeFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">كل الإضافات المركزية</option>
                <option value="GLOBAL">الإضافات العامة فقط</option>
                <option value="CATEGORY">إضافات الأقسام فقط</option>
              </select>
            </div>
          </div>

          <AsyncState
            loading={query.isLoading}
            error={query.error}
            onRetry={query.refetch}
            empty={!query.isLoading && addons.length === 0}
            emptyText="لا توجد إضافات مركزية مسجلة بعد"
          >
            <div className="addons-table-wrapper">
              <table className="addons-erp-table">
                <thead>
                  <tr>
                    <th>اسم الإضافة</th>
                    <th style={{ width: 140 }}>النطاق</th>
                    <th>القسم المستهدف</th>
                    <th style={{ width: 100 }}>سعر البيع</th>
                    <th>ملاحظات</th>
                    <th style={{ width: 90 }}>الحالة</th>
                    {canManage && <th style={{ width: 150 }}>الإجراءات</th>}
                  </tr>
                </thead>
                <tbody>
                  {addons.map((addon) => (
                    <CentralAddonRow
                      key={addon.id}
                      addon={addon}
                      categoryMap={categoryMap}
                      canManage={canManage}
                      onReload={query.refetch}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </AsyncState>

          <div className="addons-pagination-container">
            <ServerPagination
              meta={query.data?.pageMeta}
              onPageChange={setPage}
              disabled={query.isFetching}
              label="إضافة"
            />
          </div>
        </section>
      </div>
    </div>
  );
}
