import { useMemo, useState } from "react";
import { useAuthStore } from "@/store/authStore";
import { can } from "@/modules/auth/permissions/permission";
import { isConflict } from "@/api/apiError";
import { AsyncState, ConfirmAction, ConflictDialog } from "@/shared/components";
import { useProductsScreen } from "../hooks/product.queries";
import { useCreateCategory, useUpdateCategory } from "../hooks/product.mutations";
import { categoryFormSchema, categoryStatusSchema, firstProductFormError } from "../schemas/product.schema";
import "./CategoryManager.css";

function CategoryRow({ category, index, canManage, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(category.name || "");
  const [description, setDescription] = useState(category.description || "");
  const [sortOrder, setSortOrder] = useState(String(category.sortOrder ?? 0));
  const [formError, setFormError] = useState("");
  const update = useUpdateCategory(category.id);

  const resetDraft = () => {
    setName(category.name || "");
    setDescription(category.description || "");
    setSortOrder(String(category.sortOrder ?? 0));
    setFormError("");
    update.resetAttempt();
  };

  const submitRename = (event) => {
    event.preventDefault();
    update.resetAttempt();
    setFormError("");
    const parsed = categoryStatusSchema.safeParse({
      name: name.trim(),
      description: description.trim() ? description.trim() : undefined,
      sortOrder: sortOrder === "" ? undefined : Number(sortOrder),
      expectedVersion: Number(category.version ?? 0),
    });
    if (!parsed.success) {
      setFormError(firstProductFormError(parsed));
      return;
    }
    update.mutate(parsed.data, {
      onSuccess: () => {
        setEditing(false);
        onChanged?.();
      },
    });
  };

  const toggleActive = (nextActive) =>
    update.mutateAsync({
      isActive: nextActive,
      expectedVersion: Number(category.version ?? 0),
    }).then(() => onChanged?.());

  const conflict = update.isError && isConflict(update.error);

  return (
    <>
      <tr className="category-tr">
        <td data-label="م" className="col-idx">{Number(index) + 1}</td>
        <td data-label="الاسم" className="col-name">
          <strong className="category-title-text">{category.name}</strong>
        </td>
        <td data-label="الوصف" className="col-desc">
          <span className="desc-text">{category.description || "—"}</span>
        </td>
        <td data-label="الترتيب" className="col-sort tabular-nums">{category.sortOrder ?? 0}</td>
        <td data-label="الحالة" className="col-status">
          <span className={`category-status-badge ${category.isActive ? "status-active" : "status-archived"}`}>
            {category.isActive ? "نشط" : "موقوف"}
          </span>
        </td>
        <td data-label="الإصدار" className="col-ver tabular-nums">{category.version ?? 0}</td>
        <td data-label="الإجراءات" className="category-actions-cell">
          {canManage && (
            <div className="category-row-actions">
              <button
                type="button"
                className="category-action-btn btn-edit"
                onClick={() => (editing ? (setEditing(false), resetDraft()) : setEditing(true))}
              >
                {editing ? "إلغاء" : "تعديل"}
              </button>
              {category.isActive ? (
                <ConfirmAction
                  danger
                  pending={update.isPending}
                  title="إيقاف القسم"
                  message={`سيتم إيقاف القسم «${category.name}».`}
                  confirmLabel="إيقاف"
                  onConfirm={() => toggleActive(false)}
                >
                  إيقاف
                </ConfirmAction>
              ) : (
                <button
                  type="button"
                  className="category-action-btn btn-activate"
                  disabled={update.isPending}
                  onClick={() => toggleActive(true)}
                >
                  تفعيل
                </button>
              )}
            </div>
          )}
        </td>
      </tr>
      {editing && canManage && (
        <tr className="category-edit-subrow">
          <td colSpan="7">
            <form className="category-inline-edit-form" onSubmit={submitRename}>
              <div className="inline-edit-inputs">
                <label className="inline-label">
                  <span>اسم القسم</span>
                  <input
                    className="inline-input"
                    value={name}
                    disabled={update.isPending}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <label className="inline-label">
                  <span>الوصف</span>
                  <input
                    className="inline-input"
                    value={description}
                    disabled={update.isPending}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </label>
                <label className="inline-label col-order">
                  <span>الترتيب</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    className="inline-input tabular-nums"
                    value={sortOrder}
                    disabled={update.isPending}
                    onChange={(event) => setSortOrder(event.target.value)}
                  />
                </label>
              </div>
              <div className="inline-edit-actions">
                <button type="submit" className="category-submit-btn inline-btn-save" disabled={update.isPending}>
                  {update.isPending ? "حفظ..." : "حفظ التعديل"}
                </button>
              </div>
              {(formError || (update.isError && !conflict)) && (
                <p className="category-inline-error" role="alert">
                  {formError || update.error?.message || "تعذر حفظ القسم"}
                </p>
              )}
            </form>
          </td>
        </tr>
      )}
      {update.isError && !conflict && !editing && (
        <tr className="category-error-row">
          <td colSpan="7">
            <p className="category-inline-error" role="alert">
              {update.error?.message || "تعذر تحديث القسم"}
            </p>
          </td>
        </tr>
      )}
      <ConflictDialog
        open={conflict}
        onClose={update.resetAttempt}
        onReload={async () => {
          update.resetAttempt();
          resetDraft();
          await onChanged?.();
        }}
        pending={false}
      />
    </>
  );
}

export default function CategoryManager() {
  const permissions = useAuthStore((state) => state.permissions);
  const canManage = can(permissions, "products.manage");
  const screen = useProductsScreen({ page: 1, limit: 10 });
  const create = useCreateCategory();

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [sortOrder, setSortOrder] = useState("0");
  const [formError, setFormError] = useState("");

  const categories = screen.data?.filters?.categories || [];

  const { activeCount, inactiveCount } = useMemo(() => {
    let act = 0;
    let inact = 0;
    for (const c of categories) {
      if (c.isActive !== false) act++;
      else inact++;
    }
    return { activeCount: act, inactiveCount: inact };
  }, [categories]);

  const submitCreate = (event) => {
    event.preventDefault();
    create.resetAttempt();
    setFormError("");
    const parsed = categoryFormSchema.safeParse({
      name: name.trim(),
      description: description.trim() ? description.trim() : undefined,
      sortOrder: sortOrder === "" ? 0 : Number(sortOrder),
    });
    if (!parsed.success) {
      setFormError(firstProductFormError(parsed));
      return;
    }
    create.mutate(parsed.data, {
      onSuccess: async () => {
        setName("");
        setDescription("");
        setSortOrder("0");
        await screen.refetch();
      },
    });
  };

  return (
    <div className="category-split-workspace">
      {/* Right Sidebar Column (320px) */}
      <aside className="category-sidebar-panel">
        {canManage && (
          <section className="category-panel-card">
            <div className="panel-card-header">
              <span className="panel-card-title">إضافة قسم جديد</span>
              <span className="panel-badge-sub">إدخال مباشر</span>
            </div>
            <form className="category-sidebar-form" onSubmit={submitCreate}>
              <label className="category-field-label">
                <span className="label-required">اسم القسم *</span>
                <input
                  className="category-text-input"
                  placeholder="مثال: مشروبات ساخنة"
                  value={name}
                  disabled={create.isPending}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>

              <label className="category-field-label">
                <span>الوصف (اختياري)</span>
                <input
                  className="category-text-input"
                  placeholder="وصف مختصر لمحتوى القسم..."
                  value={description}
                  disabled={create.isPending}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </label>

              <label className="category-field-label">
                <span>ترتيب العرض</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  className="category-text-input tabular-nums"
                  value={sortOrder}
                  disabled={create.isPending}
                  onChange={(event) => setSortOrder(event.target.value)}
                />
              </label>

              {(formError || create.isError) && (
                <p className="category-inline-error" role="alert">
                  {formError || create.error?.message || "تعذر إنشاء القسم"}
                </p>
              )}

              <button
                type="submit"
                className="category-submit-btn"
                disabled={create.isPending}
              >
                {create.isPending ? "جاري الحفظ..." : "حفظ القسم"}
              </button>
            </form>
          </section>
        )}

        {/* Categories Summary Card */}
        <section className="category-panel-card">
          <div className="panel-card-header">
            <span className="panel-card-title">إحصائيات الأقسام</span>
          </div>
          <div className="category-stats-list">
            <div className="category-stat-row">
              <span className="stat-label">إجمالي الأقسام</span>
              <span className="stat-val">{categories.length}</span>
            </div>
            <div className="category-stat-row">
              <span className="stat-label">أقسام نشطة</span>
              <span className="stat-val stat-active">{activeCount}</span>
            </div>
            <div className="category-stat-row">
              <span className="stat-label">أقسام موقوفة</span>
              <span className="stat-val stat-inactive">{inactiveCount}</span>
            </div>
          </div>
        </section>
      </aside>

      {/* Main Workspace Column (1fr) */}
      <div className="category-main-workspace">
        <section className="category-panel-card main-table-card">
          <div className="panel-card-header table-card-header">
            <div className="table-header-title-box">
              <span className="panel-card-title">أقسام المنيو والكتالوج</span>
              <span className="category-count-pill tabular-nums">{categories.length} قسم</span>
            </div>
          </div>

          <AsyncState
            loading={screen.isLoading}
            error={screen.error}
            onRetry={screen.refetch}
            empty={!screen.isLoading && categories.length === 0}
            emptyText="لا توجد أقسام مسجلة بعد"
          >
            <div className="category-table-wrapper">
              <table className="category-erp-table">
                <thead>
                  <tr>
                    <th style={{ width: 44 }}>م</th>
                    <th>اسم القسم</th>
                    <th>الوصف</th>
                    <th style={{ width: 70 }}>الترتيب</th>
                    <th style={{ width: 90 }}>الحالة</th>
                    <th style={{ width: 70 }}>الإصدار</th>
                    <th style={{ width: 130 }}>الإجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((category, index) => (
                    <CategoryRow
                      key={category.id}
                      index={index}
                      category={category}
                      canManage={canManage}
                      onChanged={screen.refetch}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </AsyncState>
        </section>
      </div>
    </div>
  );
}
