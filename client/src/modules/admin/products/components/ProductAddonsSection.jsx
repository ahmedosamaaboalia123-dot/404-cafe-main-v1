import { useState } from "react";
import { isConflict } from "@/api/apiError";
import { ConfirmAction, ConflictDialog, Money } from "@/shared/components";
import { useMaterialsScreen } from "@/modules/admin/inventory/hooks/inventory.queries";
import {
  useCreateProductAddon,
  useDeleteProductAddon,
  useUpdateProductAddon,
} from "../hooks/product.mutations";
import {
  addonFormSchema,
  addonUpdateSchema,
  firstProductFormError,
} from "../schemas/product.schema";

function AddonEditor({ productId, addon, canManage, onReload }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    name: addon.name || "",
    sellingPrice: String(addon.sellingPrice ?? ""),
    notes: addon.notes || "",
  });
  const [error, setError] = useState("");
  const mutation = useUpdateProductAddon(productId);
  const deleteAddon = useDeleteProductAddon(productId, { onSuccess: () => onReload?.() });
  if (!canManage) {
    return (
      <li className="details-addon">
        <strong>{addon.name}</strong>
        <span><Money value={addon.sellingPrice} /></span>
        <span className="status-badge">{addon.scopeLabel || "خاص بالمنتج"}</span>
        <span className={`status-badge ${addon.isActive ? "active" : "withdrawn"}`}>
          {addon.isActive ? "نشط" : "موقوف"}
        </span>
      </li>
    );
  }
  const submit = (event) => {
    event.preventDefault();
    mutation.resetAttempt();
    setError("");
    const parsed = addonUpdateSchema.safeParse({
      name: form.name.trim(),
      sellingPrice: String(form.sellingPrice).trim(),
      notes: form.notes.trim() ? form.notes.trim() : undefined,
      expectedVersion: Number(addon.version ?? 0),
    });
    if (!parsed.success) {
      setError(firstProductFormError(parsed));
      return;
    }
    mutation.mutate(
      { addonId: String(addon.id), ...parsed.data },
      {
        onSuccess: async () => {
          setEditing(false);
          await onReload?.();
        },
      }
    );
  };
  const toggleActive = () => {
    mutation.resetAttempt();
    mutation.mutate(
      {
        addonId: String(addon.id),
        isActive: !addon.isActive,
        expectedVersion: Number(addon.version ?? 0),
      },
      { onSuccess: () => onReload?.() }
    );
  };
  const conflict = mutation.isError && isConflict(mutation.error);
  return (
    <li className="details-addon">
      <div className="details-addon__head">
        <strong>{addon.name}</strong>
        <span className="tabular-nums"><Money value={addon.sellingPrice} /></span>
        <span className="status-badge">{addon.scopeLabel || "خاص بالمنتج"}</span>
        {addon.ingredients?.length > 0 && (
          <span className="status-badge active">
            مرتبط بوصفة مخزن ({addon.ingredients.map((i) => `${i.materialName || i.materialId} × ${i.quantitySmall}`).join("، ")})
          </span>
        )}
        <span className={`status-badge ${addon.isActive ? "active" : "withdrawn"}`}>
          {addon.isActive ? "نشط" : "موقوف"}
        </span>
        <button
          type="button"
          className="details-secondary"
          onClick={() => setEditing((current) => !current)}
        >
          {editing ? "إلغاء" : "تعديل"}
        </button>
        <button
          type="button"
          className="details-secondary"
          disabled={mutation.isPending}
          onClick={toggleActive}
        >
          {addon.isActive ? "إيقاف" : "تفعيل"}
        </button>
        {addon.scope === "PRODUCT" && (
          <ConfirmAction
            danger
            title="حذف الإضافة"
            message={`سيتم حذف الإضافة «${addon.name}» من هذا المنتج.`}
            confirmLabel="حذف"
            cancelLabel="إلغاء"
            pending={deleteAddon.isPending}
            onConfirm={() =>
              new Promise((resolve, reject) => {
                deleteAddon.resetAttempt();
                deleteAddon.mutate(
                  { addonId: String(addon.id) },
                  { onSuccess: () => resolve(), onError: () => reject() }
                );
              })
            }
          >
            حذف
          </ConfirmAction>
        )}
      </div>
      {editing && (
        <form className="details-inline" onSubmit={submit}>
          <input
            aria-label="اسم الإضافة"
            value={form.name}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
          />
          <input
            aria-label="سعر الإضافة"
            inputMode="decimal"
            className="tabular-nums"
            value={form.sellingPrice}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, sellingPrice: event.target.value })}
          />
          <input
            aria-label="ملاحظات الإضافة"
            value={form.notes}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, notes: event.target.value })}
          />
          <button type="submit" className="details-primary" disabled={mutation.isPending}>
            {mutation.isPending ? "جاري الحفظ..." : "حفظ"}
          </button>
          {(error || (mutation.isError && !conflict)) && (
            <p className="details-error" role="alert">
              {error || mutation.error?.message || "تعذر حفظ الإضافة"}
            </p>
          )}
        </form>
      )}
      <ConflictDialog
        open={conflict}
        onClose={mutation.resetAttempt}
        onReload={async () => {
          mutation.resetAttempt();
          await onReload?.();
        }}
        pending={false}
      />
    </li>
  );
}

function AddonAdder({ productId, canManage, onReload }) {
  const [form, setForm] = useState({
    name: "",
    sellingPrice: "",
    notes: "",
    materialId: "",
    quantitySmall: "",
  });
  const [error, setError] = useState("");
  const mutation = useCreateProductAddon(productId);
  // PRD-F01: Allow linking an addon directly to a raw material in inventory for automatic BOM deduction
  const materialsQuery = useMaterialsScreen({ page: 1, limit: 100 });
  const materials = materialsQuery.data?.materials || [];

  if (!canManage) return null;
  const submit = (event) => {
    event.preventDefault();
    mutation.resetAttempt();
    setError("");
    const ingredients =
      form.materialId && String(form.quantitySmall).trim()
        ? [{ materialId: String(form.materialId), quantitySmall: String(form.quantitySmall).trim() }]
        : undefined;
    const parsed = addonFormSchema.safeParse({
      scope: "PRODUCT",
      name: form.name.trim(),
      sellingPrice: String(form.sellingPrice).trim(),
      notes: form.notes.trim() ? form.notes.trim() : undefined,
      ...(ingredients ? { ingredients } : {}),
      isActive: true,
      sortOrder: 0,
    });
    if (!parsed.success) {
      setError(firstProductFormError(parsed));
      return;
    }
    mutation.mutate(parsed.data, {
      onSuccess: async () => {
        setForm({ name: "", sellingPrice: "", notes: "", materialId: "", quantitySmall: "" });
        await onReload?.();
      },
    });
  };
  return (
    <form className="details-inline" onSubmit={submit}>
      <input
        placeholder="اسم الإضافة (مثال: شوت إسبريسو إضافي)"
        aria-label="اسم الإضافة"
        value={form.name}
        disabled={mutation.isPending}
        onChange={(event) => setForm({ ...form, name: event.target.value })}
      />
      <input
        placeholder="سعر البيع"
        aria-label="سعر البيع"
        inputMode="decimal"
        className="tabular-nums"
        value={form.sellingPrice}
        disabled={mutation.isPending}
        onChange={(event) => setForm({ ...form, sellingPrice: event.target.value })}
      />
      <select
        aria-label="خامة الوصفة للإضافة"
        value={form.materialId}
        disabled={mutation.isPending}
        onChange={(event) => setForm({ ...form, materialId: event.target.value })}
      >
        <option value="">بدون خصم مخزني (أو اختر خامة)</option>
        {materials.map((mat) => (
          <option key={mat.id} value={mat.id}>{mat.name}</option>
        ))}
      </select>
      {form.materialId && (
        <input
          placeholder="كمية الخصم بالوحدة الصغيرة"
          aria-label="كمية خامة الإضافة"
          inputMode="decimal"
          className="tabular-nums"
          value={form.quantitySmall}
          disabled={mutation.isPending}
          onChange={(event) => setForm({ ...form, quantitySmall: event.target.value })}
        />
      )}
      <input
        placeholder="ملاحظات (اختياري)"
        aria-label="ملاحظات"
        value={form.notes}
        disabled={mutation.isPending}
        onChange={(event) => setForm({ ...form, notes: event.target.value })}
      />
      <button type="submit" className="details-primary" disabled={mutation.isPending}>
        {mutation.isPending ? "جاري الحفظ..." : "إضافة"}
      </button>
      {(error || mutation.isError) && (
        <p className="details-error" role="alert">
          {error || mutation.error?.message || "تعذر إضافة الإضافة"}
        </p>
      )}
    </form>
  );
}

export default function ProductAddonsSection({ productId, addons, canManage, onReload }) {
  return (
    <section className="details-card">
      <h2>الإضافات المرتبطة ({addons.length})</h2>
      <AddonAdder productId={String(productId)} canManage={canManage} onReload={onReload} />
      <ul className="details-addons">
        {addons.map((addon) => (
          <AddonEditor
            key={addon.id}
            productId={String(productId)}
            addon={addon}
            canManage={canManage}
            onReload={onReload}
          />
        ))}
        {addons.length === 0 && <li className="details-empty">لا توجد إضافات بعد.</li>}
      </ul>
    </section>
  );
}
