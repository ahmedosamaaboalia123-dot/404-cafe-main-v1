import { useState } from "react";
import { isConflict } from "@/api/apiError";
import { ConflictDialog, ConfirmAction } from "@/shared/components";
import { useDebounce } from "@/shared/hooks/useDebounce";
import { useMaterialsScreen } from "@/modules/admin/inventory/hooks/inventory.queries";
import {
  useCreateProductType,
  useDeleteProductType,
  useUpdateProductType,
} from "../hooks/product.mutations";
import {
  firstProductFormError,
  productTypeSchema,
  productTypeUpdateSchema,
} from "../schemas/product.schema";

function TypeMaterialPicker({ selected, onChange, disabled }) {
  const [search, setSearch] = useState("");
  const debounced = useDebounce(search, 400);
  const query = useMaterialsScreen({ page: 1, limit: 10, search: debounced || undefined });
  const materials = query.data?.materials || [];
  const toggle = (id) => {
    const next = String(id);
    onChange(
      selected.includes(next)
        ? selected.filter((item) => item !== next)
        : [...selected, next].slice(0, 100)
    );
  };
  return (
    <div style={{ display: "grid", gap: 6, gridColumn: "auto", color: "#3e2d23" }}>
      <input
        placeholder="ابحث عن مادة خام للنوع وعلّم عليها"
        aria-label="بحث عن مادة خام للنوع"
        value={search}
        disabled={disabled}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div style={{ display: "grid", gap: 4, maxHeight: 150, overflow: "auto", paddingInlineEnd: 4 }}>
        {materials.map((material) => (
          <label key={material.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
            <input
              type="checkbox"
              checked={selected.includes(String(material.id))}
              disabled={disabled}
              onChange={() => toggle(material.id)}
            />
            <span>{material.name}</span>
          </label>
        ))}
        {!query.isLoading && materials.length === 0 && <small>لا توجد مواد مطابقة.</small>}
        {query.isError && <small>تعذر تحميل المواد.</small>}
      </div>
      {selected.length > 0 && <small>المختار: {selected.length} مادة</small>}
    </div>
  );
}

function TypeAdder({ productId, canManage, onReload }) {
  const [name, setName] = useState("");
  const [allowedMaterialIds, setAllowedMaterialIds] = useState([]);
  const [error, setError] = useState("");
  const mutation = useCreateProductType(productId);
  if (!canManage) return null;
  const submit = (event) => {
    event.preventDefault();
    mutation.resetAttempt();
    setError("");
    const parsed = productTypeSchema.safeParse({
      name: name.trim(),
      allowedMaterialIds: allowedMaterialIds.map(String),
      sortOrder: 0,
    });
    if (!parsed.success) {
      setError(firstProductFormError(parsed));
      return;
    }
    mutation.mutate(parsed.data, {
      onSuccess: async () => {
        setName("");
        setAllowedMaterialIds([]);
        await onReload?.();
      },
    });
  };
  return (
    <form className="details-inline details-inline--type" onSubmit={submit}>
      <input
        placeholder="اسم نوع جديد"
        aria-label="اسم نوع جديد"
        value={name}
        disabled={mutation.isPending}
        onChange={(event) => setName(event.target.value)}
      />
      <TypeMaterialPicker
        selected={allowedMaterialIds}
        onChange={setAllowedMaterialIds}
        disabled={mutation.isPending}
      />
      <button type="submit" className="details-primary" disabled={mutation.isPending}>
        {mutation.isPending ? "جاري الحفظ..." : "إضافة نوع"}
      </button>
      {(error || mutation.isError) && (
        <p className="details-error" role="alert">
          {error || mutation.error?.message || "تعذر إضافة النوع"}
        </p>
      )}
    </form>
  );
}

function TypeRowEditor({ productId, type, onReload, onClose }) {
  const [form, setForm] = useState({ name: type.name || "" });
  const [error, setError] = useState("");
  const mutation = useUpdateProductType(productId);
  const submit = (event) => {
    event.preventDefault();
    mutation.resetAttempt();
    setError("");
    const parsed = productTypeUpdateSchema.safeParse({
      name: form.name.trim(),
      expectedVersion: Number(type.version ?? 0),
    });
    if (!parsed.success) {
      setError(firstProductFormError(parsed));
      return;
    }
    mutation.mutate(
      { typeId: String(type.id), ...parsed.data },
      {
        onSuccess: async () => {
          onClose?.();
          await onReload?.();
        },
      }
    );
  };
  const toggleActive = () => {
    mutation.resetAttempt();
    mutation.mutate(
      {
        typeId: String(type.id),
        isActive: !type.isActive,
        expectedVersion: Number(type.version ?? 0),
      },
      {
        onSuccess: async () => {
          onClose?.();
          await onReload?.();
        },
      }
    );
  };
  const conflict = mutation.isError && isConflict(mutation.error);
  return (
    <tr>
      <td colSpan={6}>
        <form className="details-inline details-inline--type-edit" onSubmit={submit}>
          <input
            aria-label="تعديل اسم النوع"
            value={form.name}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
          />
          <button type="submit" className="details-primary" disabled={mutation.isPending}>
            {mutation.isPending ? "جاري الحفظ..." : "حفظ"}
          </button>
          <button
            type="button"
            className="details-secondary"
            disabled={mutation.isPending}
            onClick={toggleActive}
          >
            {type.isActive ? "إيقاف النوع" : "تفعيل النوع"}
          </button>
          <button
            type="button"
            className="details-secondary"
            disabled={mutation.isPending}
            onClick={() => onClose?.()}
          >
            إلغاء
          </button>
          {(error || (mutation.isError && !conflict)) && (
            <p className="details-error" role="alert">
              {error || mutation.error?.message || "تعذر حفظ النوع"}
            </p>
          )}
        </form>
        <ConflictDialog
          open={conflict}
          onClose={mutation.resetAttempt}
          onReload={async () => {
            mutation.resetAttempt();
            onClose?.();
            await onReload?.();
          }}
          pending={false}
        />
      </td>
    </tr>
  );
}

function TypeDeleteButton({ productId, type, onReload }) {
  const deleteType = useDeleteProductType(productId);
  const commitDelete = () =>
    new Promise((resolve, reject) => {
      deleteType.resetAttempt();
      deleteType.mutate(
        { typeId: String(type.id) },
        {
          onSuccess: () => {
            onReload?.();
            resolve();
          },
          onError: () => reject(),
        }
      );
    });
  const conflict = deleteType.isError && isConflict(deleteType.error);
  return (
    <>
      <ConfirmAction
        title="حذف النوع"
        message={`سيتم حذف «${type.name}» مع كل الأحجام التابعة له ووصفاتها.`}
        confirmLabel="حذف"
        cancelLabel="إلغاء"
        danger
        pending={deleteType.isPending}
        onConfirm={commitDelete}
      >
        حذف
      </ConfirmAction>
      <ConflictDialog
        open={conflict}
        onClose={deleteType.resetAttempt}
        onReload={async () => {
          deleteType.resetAttempt();
          await onReload?.();
        }}
        pending={false}
      />
    </>
  );
}

export default function ProductTypesSection({ productId, types, sizes, canManage, onReload }) {
  const [editingTypeId, setEditingTypeId] = useState(null);
  return (
    <section className="details-card">
      <h2>الأنواع ({types.length})</h2>
      <TypeAdder productId={String(productId)} canManage={canManage} onReload={onReload} />
      <div className="table-responsive">
        <table className="details-types-table">
          <thead>
            <tr>
              <th>م</th>
              <th>النوع</th>
              <th>المكونات (المواد)</th>
              <th>الأحجام</th>
              <th>الحالة</th>
              {canManage && <th>إجراءات</th>}
            </tr>
          </thead>
          <tbody>
            {types.map((type, index) => {
              const typeSizes = sizes.filter((size) => String(size.typeId) === String(type.id));
              return [
                <tr key={type.id} className={editingTypeId === String(type.id) ? "details-editing-row" : ""}>
                  <td data-label="م" className="tabular-nums">{index + 1}</td>
                  <td data-label="النوع"><strong>{type.name}</strong></td>
                  <td data-label="المكونات">
                    {type.allowedMaterials?.length ? (
                      <div className="details-type-materials">
                        {type.allowedMaterials.map((material) => (
                          <span key={material.id}>{material.name}</span>
                        ))}
                      </div>
                    ) : (
                      <span className="details-empty">—</span>
                    )}
                  </td>
                  <td data-label="الأحجام" className="tabular-nums">{typeSizes.length}</td>
                  <td data-label="الحالة">
                    <span className={`status-badge ${type.isActive ? "active" : "withdrawn"}`}>
                      {type.isActive ? "نشط" : "موقوف"}
                    </span>
                  </td>
                  {canManage && (
                    <td data-label="إجراءات">
                      <div className="details-row-actions">
                        <button
                          type="button"
                          className="details-secondary"
                          onClick={() =>
                            setEditingTypeId(editingTypeId === String(type.id) ? null : String(type.id))
                          }
                        >
                          {editingTypeId === String(type.id) ? "إلغاء" : "تعديل"}
                        </button>
                        <TypeDeleteButton
                          productId={String(productId)}
                          type={type}
                          onReload={onReload}
                        />
                      </div>
                    </td>
                  )}
                </tr>,
                editingTypeId === String(type.id) && (
                  <TypeRowEditor
                    key={`${type.id}:edit`}
                    productId={String(productId)}
                    type={type}
                    onReload={onReload}
                    onClose={() => setEditingTypeId(null)}
                  />
                ),
              ];
            })}
            {types.length === 0 && (
              <tr>
                <td colSpan={canManage ? 6 : 5}>
                  <span className="details-empty">لا توجد أنواع بعد.</span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
