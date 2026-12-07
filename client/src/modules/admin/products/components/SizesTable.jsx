import { useState } from "react";
import { isConflict } from "@/api/apiError";
import { ConflictDialog, ConfirmAction, Money } from "@/shared/components";
import { useMaterialsScreen } from "@/modules/admin/inventory/hooks/inventory.queries";
import { useDeleteProductSize, useReplaceRecipe, useUpdateProductSize } from "../hooks/product.mutations";
import { firstProductFormError, productSizeUpdateSchema, recipeSchema } from "../schemas/product.schema";

const num = (value) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const typeName = (types, size) =>
  types.find((item) => String(item.id) === String(size.typeId))?.name || "—";

export function SizeIngredients({ recipe }) {
  if (!recipe?.ingredients?.length) return <span className="details-empty">لا وصفة</span>;
  return (
    <div className="details-type-materials sizes-summary-chips">
      {recipe.ingredients.map((item, index) => (
        <span key={`${item.materialId}-${index}`}>
          {item.materialName || item.materialId}
          {" × "}
          {item.quantitySmall}
        </span>
      ))}
    </div>
  );
}

function SizeRowEditor({ productId, types, size, recipe, onReload, onClose }) {
  const originalType = String(size.typeId);
  const [form, setForm] = useState({
    typeId: types.some((item) => String(item.id) === originalType) ? originalType : (types[0]?.id ? String(types[0].id) : ""),
    name: size.name || "",
    sellingPrice: String(size.sellingPrice ?? ""),
    quantities: Object.fromEntries(
      (recipe?.ingredients || []).map((item) => [String(item.materialId), String(item.quantitySmall)]),
    ),
    lossPercents: Object.fromEntries(
      (recipe?.ingredients || []).map((item) => [String(item.materialId), String(item.lossPercent ?? item.prepLossPercent ?? "0")]),
    ),
  });
  const [customMaterialId, setCustomMaterialId] = useState("");
  const [customMaterials, setCustomMaterials] = useState(() =>
    (recipe?.ingredients || []).map((item) => ({
      id: String(item.materialId),
      name: item.materialName || String(item.materialId),
      smallUnitName: item.unitName || "",
    })),
  );
  const [error, setError] = useState("");
  const updateSize = useUpdateProductSize(productId);
  const replaceRecipe = useReplaceRecipe(productId);

  const activeType = types.find((item) => String(item.id) === String(form.typeId));
  const typeAllowedMaterials = activeType?.allowedMaterials || [];
  const materialsQuery = useMaterialsScreen(
    { page: 1, limit: 100 },
    { enabled: typeAllowedMaterials.length === 0 }
  );
  const allInventoryMaterials = materialsQuery.data?.materials || [];
  const allInventoryUnits = materialsQuery.data?.filters?.units || [];
  const allowedMaterials =
    typeAllowedMaterials.length > 0 ? typeAllowedMaterials : customMaterials;
  const materialsById = new Map(allowedMaterials.map((material) => [String(material.id), material]));
  const setQuantity = (id, value) =>
    setForm((current) => ({ ...current, quantities: { ...current.quantities, [id]: value } }));
  const setLossPercent = (id, value) =>
    setForm((current) => ({ ...current, lossPercents: { ...current.lossPercents, [id]: value } }));

  const addCustomMaterial = () => {
    if (!customMaterialId) return;
    const found = allInventoryMaterials.find((m) => String(m.id) === String(customMaterialId));
    if (!found) return;
    if (!customMaterials.some((m) => String(m.id) === String(found.id))) {
      const smallUnitName =
        allInventoryUnits.find((u) => String(u.id) === String(found.smallUnitId))?.nameAr || "";
      setCustomMaterials((prev) => [
        ...prev,
        { id: String(found.id), name: found.name, smallUnitName },
      ]);
    }
    setCustomMaterialId("");
  };

  const ready = Boolean(form.typeId) && Boolean(materialsById.size);
  const conflictSize = updateSize.isError && isConflict(updateSize.error);
  const conflictRecipe = replaceRecipe.isError && isConflict(replaceRecipe.error);
  const pending = updateSize.isPending || replaceRecipe.isPending;

  const saveQuantities = () => {
    const ingredients = allowedMaterials
      .map((material) => ({
        materialId: String(material.id),
        quantitySmall: String(form.quantities[String(material.id)] ?? "").trim(),
        lossPercent: String(form.lossPercents?.[String(material.id)] ?? "0").trim(),
      }))
      .filter((item) => item.quantitySmall !== "");
    if (allowedMaterials.length > 0 && ingredients.length === 0) {
      setError("أدخل كمية مكون واحد على الأقل");
      return false;
    }
    if (ingredients.length === 0) {
      onClose?.();
      onReload?.();
      return true;
    }
    const parsed = recipeSchema.safeParse({ ingredients });
    if (!parsed.success) {
      setError(firstProductFormError(parsed));
      return false;
    }
    replaceRecipe.mutate(
      {
        productSizeId: String(size.id),
        ingredients: parsed.data.ingredients,
        ...(recipe ? { expectedVersion: Number(recipe.version ?? 0) } : {}),
      },
      {
        onSuccess: () => {
          onClose?.();
          onReload?.();
        },
      },
    );
    return true;
  };

  const save = (event) => {
    event.preventDefault();
    updateSize.resetAttempt();
    replaceRecipe.resetAttempt();
    setError("");
    const parsed = productSizeUpdateSchema.safeParse({
      ...(form.typeId !== originalType ? { typeId: String(form.typeId) } : {}),
      name: form.name.trim(),
      sellingPrice: String(form.sellingPrice).trim(),
      expectedVersion: Number(size.version ?? 0),
    });
    if (!parsed.success) {
      setError(firstProductFormError(parsed));
      return;
    }
    updateSize.mutate(
      { sizeId: String(size.id), ...parsed.data },
      {
        onSuccess: () => {
          if (!ready) {
            onClose?.();
            onReload?.();
          } else if (saveQuantities()) {
            return;
          } else {
            onReload?.();
          }
        },
      },
    );
  };

  return (
    <tr>
      <td colSpan={8}>
        <form className="sizes-edit" onSubmit={save}>
          <label>
            النوع
            <select
              aria-label="تعديل نوع الحجم"
              value={form.typeId}
              disabled={pending}
              onChange={(event) => setForm({ ...form, typeId: event.target.value, quantities: {} })}
            >
              {types.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>
          <label>
            اسم الحجم
            <input aria-label="تعديل اسم الحجم" value={form.name} disabled={pending} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </label>
          <label>
            سعر البيع
            <input aria-label="تعديل سعر البيع" inputMode="decimal" value={form.sellingPrice} disabled={pending} onChange={(event) => setForm({ ...form, sellingPrice: event.target.value })} />
          </label>
          {typeAllowedMaterials.length === 0 && allInventoryMaterials.length > 0 && (
            <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <select
                aria-label="إضافة خامة لتعديل الوصفة"
                value={customMaterialId}
                disabled={pending}
                onChange={(e) => setCustomMaterialId(e.target.value)}
              >
                <option value="">+ إضافة خامة أخرى للوصفة</option>
                {allInventoryMaterials.map((mat) => (
                  <option key={mat.id} value={mat.id}>{mat.name}</option>
                ))}
              </select>
              <button type="button" className="sizes-secondary" disabled={pending || !customMaterialId} onClick={addCustomMaterial}>
                إدراج الخامة
              </button>
            </div>
          )}
          {allowedMaterials.length > 0 && (
            <fieldset className="sizes-quantities">
              <legend>المكونات وفاقد التحضير</legend>
              {allowedMaterials.map((material) => (
                <div key={material.id} className="sizes-quantity" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ minWidth: 120 }}>
                    <strong>{material.name}</strong>
                    {material.smallUnitName && <small> ({material.smallUnitName})</small>}
                  </span>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <span style={{ fontSize: "0.8rem", color: "#64748b" }}>الكمية:</span>
                    <input
                      inputMode="decimal"
                      placeholder="0"
                      aria-label={`تعديل كمية ${material.name}`}
                      style={{ width: 80 }}
                      value={String(form.quantities[String(material.id)] ?? "")}
                      disabled={pending}
                      onChange={(event) => setQuantity(material.id, event.target.value)}
                    />
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <span style={{ fontSize: "0.8rem", color: "#64748b" }}>% فاقد:</span>
                    <input
                      inputMode="decimal"
                      placeholder="0"
                      aria-label={`تعديل نسبة فاقد ${material.name}`}
                      style={{ width: 60 }}
                      value={String(form.lossPercents[String(material.id)] ?? "")}
                      disabled={pending}
                      onChange={(event) => setLossPercent(material.id, event.target.value)}
                    />
                  </label>
                </div>
              ))}
            </fieldset>
          )}
          <div className="sizes-edit__actions">
            <button type="submit" className="sizes-primary" disabled={pending}>
              {pending ? "جاري الحفظ..." : "حفظ"}
            </button>
            <button type="button" className="sizes-secondary" disabled={pending} onClick={() => onClose?.()}>
              إلغاء
            </button>
          </div>
          {(error || (updateSize.isError && !conflictSize) || (replaceRecipe.isError && !conflictRecipe)) && (
            <p className="sizes-error" role="alert">
              {error || updateSize.error?.message || replaceRecipe.error?.message || "تعذر حفظ الحجم"}
            </p>
          )}
        </form>
        <ConflictDialog
          open={conflictSize}
          onClose={updateSize.resetAttempt}
          onReload={async () => { updateSize.resetAttempt(); onClose?.(); await onReload?.(); }}
          pending={false}
        />
        <ConflictDialog
          open={conflictRecipe}
          onClose={replaceRecipe.resetAttempt}
          onReload={async () => { replaceRecipe.resetAttempt(); onClose?.(); await onReload?.(); }}
          pending={false}
        />
      </td>
    </tr>
  );
}

export default function SizesTable({ productId, types, sizes, recipeBySize, costBySize, canManage, onReload }) {
  const [editingId, setEditingId] = useState(null);
  const deleteSize = useDeleteProductSize(productId);
  if (sizes.length === 0) return <p className="details-empty">لا توجد أحجام بعد.</p>;

  const commitDelete = (sizeId) =>
    new Promise((resolve, reject) => {
      deleteSize.resetAttempt();
      deleteSize.mutate(
        { sizeId: String(sizeId) },
        {
          onSuccess: () => { onReload?.(); resolve(); },
          onError: () => reject(),
        },
      );
    });
  const conflict = deleteSize.isError && isConflict(deleteSize.error);

  return (
    <div className="table-responsive">
      <table className="sizes-summary-table">
        <thead>
          <tr>
            <th>م</th>
            <th>النوع</th>
            <th>الحجم</th>
            <th>سعر البيع</th>
            <th>المكونات</th>
            <th>التكلفة</th>
            <th>الربح</th>
            {canManage && <th>إجراءات</th>}
          </tr>
        </thead>
        <tbody>
          {sizes.map((size, index) => {
            const recipe = recipeBySize[String(size.id)];
            const cost = costBySize[String(size.id)];
            return [
              <tr key={size.id} className={editingId === String(size.id) ? "sizes-editing-row" : ""}>
                <td data-label="م">{index + 1}</td>
                <td data-label="النوع">{typeName(types, size)}</td>
                <td data-label="الحجم"><strong>{size.name}</strong></td>
                <td data-label="سعر البيع"><Money value={size.sellingPrice} /></td>
                <td data-label="المكونات"><SizeIngredients recipe={recipe} /></td>
                <td data-label="التكلفة">{cost?.cost == null ? "—" : <Money value={cost.cost} />}</td>
                <td data-label="الربح">
                  <div style={{ display: "grid", gap: 4 }}>
                    <span>{cost?.profit == null ? "—" : <Money value={cost.profit} />}</span>
                    {cost?.stockHealth && (
                      <small
                        className={`status-badge ${
                          cost.stockHealth === "HEALTHY" ? "active" : "withdrawn"
                        }`}
                      >
                        {cost.stockHealthLabel || cost.stockHealth}
                      </small>
                    )}
                  </div>
                </td>
                {canManage && (
                  <td data-label="إجراءات">
                    <div className="details-row-actions">
                      <button type="button" className="details-secondary" onClick={() => setEditingId(editingId === String(size.id) ? null : String(size.id))}>
                        {editingId === String(size.id) ? "إلغاء" : "تعديل"}
                      </button>
                      <ConfirmAction
                        title="حذف الحجم"
                        message={`سيتم حذف حجم «${size.name}» ووصفته نهائيًا.`}
                        confirmLabel="حذف"
                        cancelLabel="إلغاء"
                        danger
                        pending={deleteSize.isPending}
                        onConfirm={() => commitDelete(size.id)}
                      >
                        حذف
                      </ConfirmAction>
                    </div>
                  </td>
                )}
              </tr>,
              editingId === String(size.id) && (
                <SizeRowEditor
                  key={`${size.id}:edit`}
                  productId={productId}
                  types={types}
                  size={size}
                  recipe={recipe}
                  onReload={onReload}
                  onClose={() => setEditingId(null)}
                />
              ),
            ];
          })}
        </tbody>
      </table>
      <ConflictDialog
        open={conflict}
        onClose={deleteSize.resetAttempt}
        onReload={async () => { deleteSize.resetAttempt(); await onReload?.(); }}
        pending={false}
      />
    </div>
  );
}