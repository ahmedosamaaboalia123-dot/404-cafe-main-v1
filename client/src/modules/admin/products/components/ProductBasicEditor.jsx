import { useEffect, useMemo, useRef, useState } from "react";
import { isConflict } from "@/api/apiError";
import { ConflictDialog } from "@/shared/components";
import { useUpdateProduct } from "../hooks/product.mutations";
import { useDeleteMedia } from "../hooks/media.hooks";
import { firstProductFormError, productUpdateSchema } from "../schemas/product.schema";
import { PRODUCT_ARCHETYPE_LABELS } from "../adapters/product.adapter";
import MediaPicker from "./MediaPicker";

export default function ProductBasicEditor({ product, categories, canManage, onReload, onDirtyChange }) {
  const [form, setForm] = useState({
    name: product.name || "",
    categoryId: product.categoryId ? String(product.categoryId) : "",
    description: product.description || "",
    archetype: product.archetype || "VARIANT_MATRIX",
    sku: product.sku || "",
    barcode: product.barcode || "",
    isVisibleInMenu: Boolean(product.isVisibleInMenu),
    status: product.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
    imageId: product.imageId ? String(product.imageId) : null,
    imageUrl: product.imageUrl || null,
  });
  const [formError, setFormError] = useState("");
  const freshImage = useRef(null);
  const mutation = useUpdateProduct(product.id);
  const deleteMedia = useDeleteMedia();

  // PRD-U08: Track dirty state for Defensive Fiori Dirty Modal
  const isDirty = useMemo(() => {
    return (
      (form.name || "") !== (product.name || "") ||
      String(form.categoryId || "") !== String(product.categoryId || "") ||
      (form.description || "") !== (product.description || "") ||
      (form.archetype || "VARIANT_MATRIX") !== (product.archetype || "VARIANT_MATRIX") ||
      (form.sku || "") !== (product.sku || "") ||
      (form.barcode || "") !== (product.barcode || "") ||
      Boolean(form.isVisibleInMenu) !== Boolean(product.isVisibleInMenu) ||
      form.status !== (product.status === "INACTIVE" ? "INACTIVE" : "ACTIVE")
    );
  }, [form, product]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  // PRD-C17: O(1) category lookup map
  const categoryMap = useMemo(
    () => new Map((categories || []).map((item) => [String(item.id), item.name])),
    [categories]
  );

  const submit = (event) => {
    event.preventDefault();
    mutation.resetAttempt();
    setFormError("");
    const parsed = productUpdateSchema.safeParse({
      name: form.name.trim(),
      description: form.description.trim() ? form.description.trim() : undefined,
      archetype: form.archetype,
      sku: form.sku.trim() ? form.sku.trim() : null,
      barcode: form.barcode.trim() ? form.barcode.trim() : null,
      imageId: form.imageId ? String(form.imageId) : null,
      categoryId: form.categoryId ? String(form.categoryId) : undefined,
      isVisibleInMenu: Boolean(form.isVisibleInMenu),
      status: form.status,
      expectedVersion: Number(product.version ?? 0),
    });
    if (!parsed.success) {
      setFormError(firstProductFormError(parsed));
      return;
    }
    mutation.mutate(parsed.data, {
      onSuccess: () => {
        freshImage.current = null;
        onReload?.();
      },
      onError: () => {
        const fresh = freshImage.current;
        freshImage.current = null;
        if (!fresh?.id) return;
        setForm((current) => ({
          ...current,
          imageId: product.imageId ? String(product.imageId) : null,
          imageUrl: product.imageUrl || null,
        }));
        deleteMedia.mutate(
          { mediaId: fresh.id, expectedVersion: Number(fresh.version ?? 0) },
          { onError: () => {} }
        );
      },
    });
  };

  const quickPatch = (patch) => {
    mutation.resetAttempt();
    setFormError("");
    mutation.mutate(
      { ...patch, expectedVersion: Number(product.version ?? 0) },
      { onSuccess: () => onReload?.() }
    );
  };

  if (!canManage) {
    return (
      <dl className="details-readonly">
        <div><dt>الاسم</dt><dd>{product.name}</dd></div>
        <div><dt>القسم</dt><dd>{categoryMap.get(String(product.categoryId)) || "—"}</dd></div>
        <div><dt>النمط</dt><dd>{product.archetypeLabel || PRODUCT_ARCHETYPE_LABELS[product.archetype] || "—"}</dd></div>
        <div><dt>كود الصنف (SKU)</dt><dd className="tabular-nums">{product.sku || "—"}</dd></div>
        <div><dt>الباركود</dt><dd className="tabular-nums">{product.barcode || "—"}</dd></div>
        <div><dt>الوصف</dt><dd>{product.description || "—"}</dd></div>
        <div><dt>الحالة</dt><dd>{product.statusLabel}</dd></div>
        <div><dt>الظهور</dt><dd>{product.isVisibleInMenu ? "في المنيو" : "مخفي"}</dd></div>
      </dl>
    );
  }

  const conflict = mutation.isError && isConflict(mutation.error);

  return (
    <>
      <form className="details-form" onSubmit={submit}>
        <label>
          اسم المنتج
          <input
            value={form.name}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
          />
        </label>
        <label>
          القسم
          <select
            value={form.categoryId}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, categoryId: event.target.value })}
          >
            <option value="">اختر القسم</option>
            {categories.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <label>
          نمط الصنف (Archetype)
          <select
            value={form.archetype}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, archetype: event.target.value })}
          >
            <option value="VARIANT_MATRIX">متعدد الأنواع والأحجام</option>
            <option value="SIMPLE">منتج بسيط (سعر موحد)</option>
            <option value="RETAIL">منتج معبأ / تجزئة (باركود)</option>
          </select>
        </label>
        <label>
          كود الصنف (SKU)
          <input
            className="tabular-nums"
            placeholder="مثال: ESP-01"
            value={form.sku}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, sku: event.target.value })}
          />
        </label>
        <label>
          الباركود (Barcode)
          <input
            className="tabular-nums"
            placeholder="مثال: 6221234567890"
            value={form.barcode}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, barcode: event.target.value })}
          />
        </label>
        <label>
          الحالة
          <select
            value={form.status}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, status: event.target.value })}
          >
            <option value="ACTIVE">نشط</option>
            <option value="INACTIVE">موقوف</option>
          </select>
        </label>
        <label className="details-form__wide">
          الوصف
          <textarea
            value={form.description}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, description: event.target.value })}
          />
        </label>
        <label className="details-check">
          <input
            type="checkbox"
            checked={form.isVisibleInMenu}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, isVisibleInMenu: event.target.checked })}
          />
          ظاهر في المنيو
        </label>
        <div className="details-form__wide">
          <span className="details-label">الصورة</span>
          <MediaPicker
            value={form.imageId}
            imageUrl={form.imageUrl}
            onChange={(id, meta = {}) => {
              freshImage.current = meta.fresh && id ? { id: String(id), version: meta.version } : null;
              setForm((current) => ({ ...current, imageId: id, imageUrl: meta.url ?? null }));
            }}
          />
        </div>
        <div className="details-form__actions">
          <button type="submit" className="details-primary" disabled={mutation.isPending}>
            {mutation.isPending ? "جاري الحفظ..." : "حفظ التعديلات"}
          </button>
          <button
            type="button"
            className="details-secondary"
            disabled={mutation.isPending}
            onClick={() => quickPatch({ status: product.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" })}
          >
            {product.status === "ACTIVE" ? "إيقاف" : "تفعيل"}
          </button>
          <button
            type="button"
            className="details-secondary"
            disabled={mutation.isPending}
            onClick={() => quickPatch({ isVisibleInMenu: !product.isVisibleInMenu })}
          >
            {product.isVisibleInMenu ? "إخفاء من المنيو" : "إظهار في المنيو"}
          </button>
        </div>
        {(formError || (mutation.isError && !conflict)) && (
          <p className="details-error" role="alert">
            {formError || mutation.error?.message || "تعذر حفظ المنتج"}
          </p>
        )}
      </form>
      <ConflictDialog
        open={conflict}
        onClose={mutation.resetAttempt}
        onReload={async () => {
          mutation.resetAttempt();
          await onReload?.();
        }}
        pending={false}
      />
    </>
  );
}
