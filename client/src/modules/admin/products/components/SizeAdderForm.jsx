import { useMemo, useState } from "react";
import { isConflict } from "@/api/apiError";
import { ConflictDialog, Money } from "@/shared/components";
import { useMaterialsScreen } from "@/modules/admin/inventory/hooks/inventory.queries";
import { useCreateProductSize } from "../hooks/product.mutations";
import { firstProductFormError, productSizeSchema } from "../schemas/product.schema";

const num = (value) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const lineCost = (qty, material) => {
  const factor = num(material.conversionFactor);
  const price = num(material.referenceLargeUnitPrice);
  if (qty <= 0 || factor <= 0 || price <= 0) return 0;
  return (qty / factor) * price;
};

export default function SizeAdderForm({ productId, types, canManage, onReload }) {
  const [form, setForm] = useState({ typeId: "", name: "", sellingPrice: "", quantities: {}, lossPercents: {} });
  const [customMaterialId, setCustomMaterialId] = useState("");
  const [customMaterials, setCustomMaterials] = useState([]);
  const [error, setError] = useState("");
  const mutation = useCreateProductSize(productId);
  // PRD-U06: Load inventory materials so unified inline recipe builder works even without pre-linked type materials
  const materialsQuery = useMaterialsScreen({ page: 1, limit: 100 });
  const allInventoryMaterials = materialsQuery.data?.materials || [];
  const allInventoryUnits = materialsQuery.data?.filters?.units || [];
  const unitNameOf = (unitId) =>
    allInventoryUnits.find((u) => String(u.id) === String(unitId))?.nameAr || "";

  if (!canManage) return null;

  const activeType = types.find((item) => String(item.id) === String(form.typeId));
  const typeAllowedMaterials = activeType?.allowedMaterials || [];
  const allowedMaterials =
    typeAllowedMaterials.length > 0 ? typeAllowedMaterials : customMaterials;
  const materialsById = new Map(
    allowedMaterials.map((material) => [String(material.id), material]),
  );
  const setQuantity = (id, value) =>
    setForm((current) => ({ ...current, quantities: { ...current.quantities, [id]: value } }));
  const setLossPercent = (id, value) =>
    setForm((current) => ({ ...current, lossPercents: { ...current.lossPercents, [id]: value } }));

  const addCustomMaterialToRecipe = () => {
    if (!customMaterialId) return;
    const found = allInventoryMaterials.find((m) => String(m.id) === String(customMaterialId));
    if (!found) return;
    if (!customMaterials.some((m) => String(m.id) === String(found.id))) {
      setCustomMaterials((prev) => [
        ...prev,
        {
          id: String(found.id),
          name: found.name,
          referenceLargeUnitPrice: found.referenceLargeUnitPrice ?? found.lastPurchasePrice ?? null,
          conversionFactor: found.conversionFactor,
          smallUnitName: found.smallUnitName || unitNameOf(found.smallUnitId),
        },
      ]);
    }
    setCustomMaterialId("");
  };

  const estimate = useMemo(() => {
    let cost = 0;
    for (const [id, qty] of Object.entries(form.quantities)) {
      const material = materialsById.get(id);
      const lossRate = 1 + (num(form.lossPercents?.[id]) || 0) / 100;
      if (material) cost += lineCost(num(qty) * lossRate, material);
    }
    const selling = num(form.sellingPrice);
    const profit = selling - cost;
    const margin = selling > 0 ? (profit / selling) * 100 : null;
    return { cost, profit, margin };
  }, [form.quantities, form.lossPercents, form.sellingPrice, materialsById]);

  const submit = (event) => {
    event.preventDefault();
    mutation.resetAttempt();
    setError("");
    const ingredients = allowedMaterials
      .map((material) => ({
        materialId: String(material.id),
        quantitySmall: String(form.quantities[String(material.id)] ?? "").trim(),
        lossPercent: String(form.lossPercents?.[String(material.id)] ?? "0").trim()
      }))
      .filter((item) => item.quantitySmall !== "");
    if (allowedMaterials.length > 0 && ingredients.length === 0) {
      setError("أدخل كمية مكون واحد على الأقل");
      return;
    }
    const parsed = productSizeSchema.safeParse({
      ...(form.typeId ? { typeId: String(form.typeId) } : {}),
      name: form.name.trim(),
      sellingPrice: String(form.sellingPrice).trim(),
      sortOrder: 0,
      ...(ingredients.length ? { ingredients } : {}),
    });
    if (!parsed.success) {
      setError(firstProductFormError(parsed));
      return;
    }
    mutation.mutate(parsed.data, {
      onSuccess: async () => {
        setForm({ typeId: "", name: "", sellingPrice: "", quantities: {}, lossPercents: {} });
        setCustomMaterials([]);
        await onReload?.();
      },
    });
  };
  const conflict = mutation.isError && isConflict(mutation.error);
  return (
    <>
      <form className="sizes-adder" onSubmit={submit}>
        <label>
          النوع (اختياري للمنتج البسيط)
          <select
            aria-label="النوع"
            value={form.typeId}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, typeId: event.target.value, quantities: {} })}
          >
            <option value="">اختر النوع (أو اتركه للموحد)</option>
            {types.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <label>
          اسم الحجم
          <input
            placeholder="مثال: كبير / صغير"
            aria-label="اسم الحجم"
            value={form.name}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
          />
        </label>
        <label>
          سعر البيع
          <input
            placeholder="0.00"
            aria-label="سعر البيع"
            inputMode="decimal"
            value={form.sellingPrice}
            disabled={mutation.isPending}
            onChange={(event) => setForm({ ...form, sellingPrice: event.target.value })}
          />
        </label>
        {typeAllowedMaterials.length === 0 && allInventoryMaterials.length > 0 && (
          <div className="sizes-inline-picker" style={{ gridColumn: "1 / -1", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <select
              aria-label="إضافة خامة للوصفة"
              value={customMaterialId}
              onChange={(e) => setCustomMaterialId(e.target.value)}
            >
              <option value="">+ اختر خامة من المخزن لإضافتها للوصفة مباشرة</option>
              {allInventoryMaterials.map((mat) => (
                <option key={mat.id} value={mat.id}>{mat.name}</option>
              ))}
            </select>
            <button type="button" className="sizes-secondary" onClick={addCustomMaterialToRecipe}>
              إدراج الخامة بالوصفة
            </button>
          </div>
        )}
        {allowedMaterials.length > 0 && (
          <fieldset className="sizes-quantities">
            <legend>كميات المكونات وفاقد التحضير</legend>
            {allowedMaterials.map((material) => (
              <div key={material.id} className="sizes-quantity" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ minWidth: 140 }}>
                  <strong>{material.name}</strong>
                  {material.smallUnitName && <small> ({material.smallUnitName})</small>}
                </span>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <span style={{ fontSize: "0.8rem", color: "#64748b" }}>الكمية:</span>
                  <input
                    inputMode="decimal"
                    placeholder="0"
                    aria-label={`كمية ${material.name}`}
                    style={{ width: 80 }}
                    value={String(form.quantities[String(material.id)] ?? "")}
                    disabled={mutation.isPending}
                    onChange={(event) => setQuantity(material.id, event.target.value)}
                  />
                </label>
                {/* PRD-U07: Yield / Preparation Loss Percent input */}
                <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <span style={{ fontSize: "0.8rem", color: "#64748b" }}>% فاقد:</span>
                  <input
                    inputMode="decimal"
                    placeholder="0"
                    aria-label={`نسبة فاقد ${material.name}`}
                    style={{ width: 60 }}
                    value={String(form.lossPercents[String(material.id)] ?? "")}
                    disabled={mutation.isPending}
                    onChange={(event) => setLossPercent(material.id, event.target.value)}
                  />
                </label>
              </div>
            ))}
          </fieldset>
        )}
        <div className="sizes-adder__footer">
          <div className="sizes-adder__estimate" style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <span>التكلفة التقديرية: <Money value={String(Math.round(estimate.cost * 100) / 100)} /></span>
            <span>الربح التقديري: <Money value={String(Math.round(estimate.profit * 100) / 100)} /></span>
            {/* PRD-U07: Colored Margin Health Indicator */}
            {estimate.margin == null ? (
              <span>الهامش: —</span>
            ) : estimate.margin >= 50 ? (
              <span style={{ color: "#16a34a", background: "#f0fdf4", padding: "2px 8px", border: "1px solid #bbf7d0", fontWeight: 700 }} className="tabular-nums">
                الهامش: {estimate.margin.toFixed(1)}% (ممتاز ✅)
              </span>
            ) : estimate.margin >= 25 ? (
              <span style={{ color: "#d97706", background: "#fffbeb", padding: "2px 8px", border: "1px solid #fde68a", fontWeight: 700 }} className="tabular-nums">
                الهامش: {estimate.margin.toFixed(1)}% (متوسط ⚠️)
              </span>
            ) : (
              <span style={{ color: "#dc2626", background: "#fef2f2", padding: "2px 8px", border: "1px solid #fecaca", fontWeight: 700 }} className="tabular-nums">
                الهامش: {estimate.margin.toFixed(1)}% (ضعيف 🚨)
              </span>
            )}
          </div>
          <button type="submit" className="sizes-primary" disabled={mutation.isPending}>
            {mutation.isPending ? "جاري الحفظ..." : "إضافة حجم"}
          </button>
        </div>
        {(error || (mutation.isError && !conflict)) && (
          <p className="sizes-error" role="alert">{error || mutation.error?.message || "تعذر إضافة الحجم"}</p>
        )}
      </form>
      <ConflictDialog
        open={conflict}
        onClose={mutation.resetAttempt}
        onReload={async () => { mutation.resetAttempt(); await onReload?.(); }}
        pending={false}
      />
    </>
  );
}