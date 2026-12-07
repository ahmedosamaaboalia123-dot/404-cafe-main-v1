import { useState } from "react";
import { PlusCircle, Trash2, Barcode, RotateCcw } from "lucide-react";
import { Money } from "@/shared/components";
import SearchSelect from "@/shared/components/SearchSelect/SearchSelect";
import { useMaterialsScreen } from "@/modules/admin/inventory/hooks/inventory.queries";
import { useCreatePurchaseGroup } from "../hooks/purchase.mutations";
import { createGroupSchema, firstPurchaseFormError } from "../schemas/purchase.schema";
import "./CreateGroupForm.css";

const todayISO = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// PUR-C08: Safe fixed-point math helper (avoids IEEE-754 float drift)
const safeMultiplyMoney = (qty, unitPrice) => {
  const q = Number(qty);
  const p = Number(unitPrice);
  if (!Number.isFinite(q) || !Number.isFinite(p) || q <= 0 || p <= 0) return "0.00";
  const scaled = Math.round(q * p * 100);
  return (scaled / 100).toFixed(2);
};

const createEmptyLine = () => ({
  key: newKey(),
  materialId: "",
  materialName: "",
  quantityLarge: "",
  largeUnitPrice: "",
  unitHint: "",
  priceHint: null,
});

const unitNameOf = (units, id) =>
  (units || []).find((unit) => String(unit.id) === String(id))?.nameAr || "";

function MaterialLineRow({ line, index, datalistId, disabled, onPatch, onRemove, canRemove, materials = [], units = [], loadingMaterials = false }) {
  const pickMaterial = (option) => {
    const match = materials.find((material) => String(material.id) === option.value);
    if (match) {
      onPatch({
        materialId: String(match.id),
        materialName: match.name,
        unitHint: unitNameOf(units, match.largeUnitId),
        priceHint: match.lastPurchasePrice,
      });
    }
  };

  const quantity = Number(line.quantityLarge);
  const price = Number(line.largeUnitPrice);
  const showHint = Number.isFinite(quantity) && Number.isFinite(price) && quantity > 0 && price > 0;

  const searchTerm = line.materialId ? "" : String(line.materialName || "").trim().toLowerCase();
  const filteredMaterials = searchTerm
    ? materials.filter(
        (m) =>
          String(m.name || "").toLowerCase().includes(searchTerm) ||
          String(m.sku || "").toLowerCase().includes(searchTerm) ||
          String(m.barcode || "").toLowerCase().includes(searchTerm)
      )
    : materials;

  return (
    <div className="purchase-line-row">
      <div className="purchase-line-field purchase-line-material">
        <SearchSelect
          id={`${datalistId}-input`}
          label={`المادة ${index + 1}`}
          placeholder="ابحث باسم المادة"
          value={line.materialId}
          search={line.materialName}
          disabled={disabled}
          loading={loadingMaterials}
          onSearch={(name) => onPatch({ materialId: "", materialName: name, unitHint: "", priceHint: null })}
          onSelect={pickMaterial}
          options={filteredMaterials.map((material) => ({
            value: String(material.id),
            label: material.name,
            description: `${unitNameOf(units, material.largeUnitId)} — آخر سعر: ${material.lastPurchasePrice ?? "—"}`
          }))}
        />
        {(line.unitHint || line.priceHint != null) && (
          <small className="purchase-line-meta">
            {line.unitHint && <span>الوحدة: {line.unitHint}</span>}
            {line.priceHint != null && (
              <span>
                آخر سعر شراء: <Money value={line.priceHint} />
              </span>
            )}
          </small>
        )}
        {/* PUR-F19: Price Fluctuation Alert (> 20% increase) */}
        {line.priceHint != null && price > 0 && Number(line.priceHint) > 0 && price > Number(line.priceHint) * 1.2 && (
          <div className="purchase-price-fluctuation-alert" style={{ color: "#d97706", fontSize: "0.8rem", marginTop: "4px" }}>
            ⚠️ تنبيه: سعر الشراء الحالي أعلى بأكثر من 20% عن آخر سعر شراء ({line.priceHint} ج.م)
          </div>
        )}
      </div>
      <div className="purchase-line-field">
        <label htmlFor={`${datalistId}-qty`}>الكمية (كبيرة)</label>
        <input
          id={`${datalistId}-qty`}
          className="purchase-input"
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          placeholder="0"
          value={line.quantityLarge}
          disabled={disabled}
          onChange={(event) => onPatch({ quantityLarge: event.target.value })}
        />
      </div>
      <div className="purchase-line-field">
        <label htmlFor={`${datalistId}-price`}>سعر الوحدة الكبيرة</label>
        <input
          id={`${datalistId}-price`}
          className="purchase-input"
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          placeholder="0"
          value={line.largeUnitPrice}
          disabled={disabled}
          onChange={(event) => onPatch({ largeUnitPrice: event.target.value })}
        />
      </div>
      <div className="purchase-line-side">
        {showHint && (
          <small className="purchase-line-estimate">
            قيمة تقديرية من المدخلات: <Money value={safeMultiplyMoney(quantity, price)} />
          </small>
        )}
        {canRemove && (
          <button
            type="button"
            className="purchase-line-remove"
            aria-label={`حذف البند ${index + 1}`}
            disabled={disabled}
            onClick={onRemove}
          >
            <Trash2 size={17} />
          </button>
        )}
      </div>
    </div>
  );
}

export function GroupLinesEditor({ lines, onLinesChange, idPrefix = "purchase-line", disabled = false }) {
  // PUR-C12: Lift materialsScreenQuery to parent editor to eliminate N+1 queries per row
  const materialsQuery = useMaterialsScreen({ page: 1, limit: 100 });
  const materials = materialsQuery.data?.materials || [];
  const units = materialsQuery.data?.filters?.units || [];

  const [barcodeInput, setBarcodeInput] = useState("");
  const [barcodeFeedback, setBarcodeFeedback] = useState("");
  const [lastDeleted, setLastDeleted] = useState(null);

  const patchLine = (key, patch) =>
    onLinesChange(lines.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  const addLine = () => onLinesChange([...lines, createEmptyLine()]);
  const removeLine = (key) => {
    const idx = lines.findIndex((item) => item.key === key);
    if (idx !== -1) {
      setLastDeleted({ item: lines[idx], index: idx });
    }
    onLinesChange(lines.filter((item) => item.key !== key));
  };

  const handleUndoDelete = () => {
    if (!lastDeleted) return;
    const next = [...lines];
    next.splice(lastDeleted.index, 0, lastDeleted.item);
    onLinesChange(next);
    setLastDeleted(null);
  };

  // PUR-F22: Optional Fast Barcode Scanner lookup
  const handleBarcodeScan = (code) => {
    const trimmed = String(code || "").trim();
    if (!trimmed) return;
    const match = materials.find(
      (m) =>
        (m.barcode && String(m.barcode).trim() === trimmed) ||
        (m.sku && String(m.sku).trim().toLowerCase() === trimmed.toLowerCase())
    );
    if (!match) {
      setBarcodeFeedback(`لم يتم العثور على مادة بالباركود أو الكود: ${trimmed}`);
      return;
    }
    setBarcodeFeedback("");
    setBarcodeInput("");

    // Check if there is an existing line with this material or an empty first line
    const existingIdx = lines.findIndex((l) => String(l.materialId) === String(match.id));
    if (existingIdx !== -1) {
      const updated = [...lines];
      const currentQty = Number(updated[existingIdx].quantityLarge) || 0;
      updated[existingIdx] = {
        ...updated[existingIdx],
        quantityLarge: String(currentQty + 1)
      };
      onLinesChange(updated);
      return;
    }

    const emptyIdx = lines.findIndex((l) => !l.materialId && !l.materialName);
    const newLineData = {
      materialId: String(match.id),
      materialName: match.name,
      quantityLarge: "1",
      largeUnitPrice: match.lastPurchasePrice ? String(match.lastPurchasePrice) : "",
      unitHint: unitNameOf(units, match.largeUnitId),
      priceHint: match.lastPurchasePrice
    };

    if (emptyIdx !== -1) {
      const updated = [...lines];
      updated[emptyIdx] = { ...updated[emptyIdx], ...newLineData };
      onLinesChange(updated);
    } else {
      onLinesChange([...lines, { key: newKey(), ...newLineData }]);
    }
  };

  // PUR-U06: Keyboard shortcuts & Barcode support (Ctrl+Enter to add row, Barcode lookup)
  const handleKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      addLine();
    }
  };

  // PUR-U13: Calculate live totals safely using integer cents
  const liveTotals = lines.reduce(
    (acc, line) => {
      const q = Number(line.quantityLarge);
      const p = Number(line.largeUnitPrice);
      if (line.materialId) acc.validCount += 1;
      if (Number.isFinite(q) && q > 0) acc.totalQty += q;
      if (Number.isFinite(q) && Number.isFinite(p) && q > 0 && p > 0) {
        acc.totalCents += Math.round(q * p * 100);
      }
      return acc;
    },
    { validCount: 0, totalQty: 0, totalCents: 0 }
  );

  return (
    <div className="purchase-lines-editor" onKeyDown={handleKeyDown}>
      {/* PUR-F22: Optional Fast Barcode Scanner Bar */}
      <div className="purchase-barcode-bar" style={{ display: "flex", gap: "8px", alignItems: "center", padding: "8px 12px", background: "var(--bg-input, #fdfbf7)", border: "1px solid var(--border-color, #e5e7eb)" }}>
        <Barcode size={18} style={{ color: "var(--primary-color, #8b5a2b)", flexShrink: 0 }} />
        <input
          type="text"
          className="purchase-input"
          style={{ minHeight: "34px", fontSize: "12.5px", flex: "1 1 220px" }}
          placeholder="مسح باركود المادة أو إدخال كود الصنف (SKU) ثم اضغط Enter للإضافة السريعة (اختياري)..."
          value={barcodeInput}
          disabled={disabled}
          onChange={(e) => setBarcodeInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              handleBarcodeScan(barcodeInput);
            }
          }}
        />
        <button
          type="button"
          className="purchase-secondary-btn"
          style={{ minHeight: "34px", padding: "0 14px", fontSize: "12px" }}
          disabled={disabled || !barcodeInput.trim()}
          onClick={() => handleBarcodeScan(barcodeInput)}
        >
          إضافة بالباركود
        </button>
      </div>
      {barcodeFeedback && (
        <small style={{ color: "#b45309", fontSize: "11.5px", fontWeight: 700 }}>
          {barcodeFeedback}
        </small>
      )}

      {/* PUR-U16: Undo Toast for deleted line */}
      {lastDeleted && (
        <div
          role="status"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "8px 12px",
            background: "#fffbeb",
            border: "1px solid #fde68a",
            color: "#92400e",
            fontSize: "12.5px",
            fontWeight: 700
          }}
        >
          <span>تم إزالة البند «{lastDeleted.item.materialName || "بند فارغ"}»</span>
          <button
            type="button"
            onClick={handleUndoDelete}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              background: "#d97706",
              color: "#fff",
              border: "none",
              padding: "4px 10px",
              fontSize: "11.5px",
              fontWeight: 700,
              cursor: "pointer"
            }}
          >
            <RotateCcw size={13} /> تراجع عن الحذف
          </button>
        </div>
      )}

      {lines.map((line, index) => (
        <MaterialLineRow
          key={line.key}
          line={line}
          index={index}
          datalistId={`${idPrefix}-${line.key}`}
          disabled={disabled}
          materials={materials}
          units={units}
          loadingMaterials={materialsQuery.isLoading}
          onPatch={(patch) => patchLine(line.key, patch)}
          onRemove={() => removeLine(line.key)}
          canRemove={lines.length > 1}
        />
      ))}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px" }}>
        <button type="button" className="purchase-line-add" disabled={disabled} onClick={addLine}>
          <PlusCircle size={17} />
          <span>إضافة بند (Ctrl+Enter)</span>
        </button>

        {/* PUR-U13: Sticky Live Totals Bar */}
        <div
          className="purchase-sticky-totals-bar"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "16px",
            padding: "8px 16px",
            background: "var(--bg-hover, #f8f3ed)",
            border: "1px solid var(--border-color, #ede3da)",
            fontSize: "13px",
            fontWeight: 700,
            fontVariantNumeric: "tabular-nums"
          }}
        >
          <span>إجمالي الأصناف: <strong>{lines.length}</strong></span>
          <span>إجمالي الكميات: <strong>{liveTotals.totalQty}</strong></span>
          <span style={{ color: "var(--primary-color, #8b5a2b)", fontSize: "14px" }}>
            الإجمالي التقديري الحي: <strong><Money value={(liveTotals.totalCents / 100).toFixed(2)} /></strong>
          </span>
        </div>
      </div>
    </div>
  );
}

export default function CreateGroupForm({ onCreated, prefilledItems = [], defaultSupplierId = null }) {
  const [lines, setLines] = useState(() => prefilledItems.length > 0 ? prefilledItems : [createEmptyLine()]);
  const [invoiceDate, setInvoiceDate] = useState(todayISO());
  const [supplierInvoiceRef, setSupplierInvoiceRef] = useState("");
  const [directSupplierId, setDirectSupplierId] = useState(defaultSupplierId || "");
  const [formError, setFormError] = useState("");
  const [created, setCreated] = useState(null);

  const createGroup = useCreatePurchaseGroup({
    onSuccess: (data) => {
      const group = data?.group || data || {};
      setCreated({ id: group.id ? String(group.id) : "", groupNo: group.groupNo || "" });
      setLines([createEmptyLine()]);
      setInvoiceDate(todayISO());
      setSupplierInvoiceRef("");
      setDirectSupplierId("");
      setFormError("");
    },
  });

  const submit = (event) => {
    event.preventDefault();
    createGroup.resetAttempt();
    setFormError("");
    setCreated(null);
    if (lines.some((item) => !item.materialId)) {
      setFormError("اختر المادة لكل بند من نتائج البحث");
      return;
    }
    const parsed = createGroupSchema.safeParse({
      items: lines.map((item) => ({
        materialId: item.materialId,
        quantityLarge: item.quantityLarge,
        largeUnitPrice: item.largeUnitPrice,
      })),
      ...(invoiceDate ? { invoiceDate } : {}),
      ...(supplierInvoiceRef.trim() ? { supplierInvoiceRef: supplierInvoiceRef.trim() } : {}),
      ...(directSupplierId ? { directSupplierId } : {}),
    });
    if (!parsed.success) {
      setFormError(firstPurchaseFormError(parsed));
      return;
    }
    createGroup.mutate(parsed.data);
  };

  return (
    <section className="create-group-card" aria-label="إنشاء مجموعة شراء">
      <header className="create-group-header">
        <h2>إنشاء مجموعة شراء</h2>
        <p>أضف بندًا واحدًا على الأقل — كل بند: مادة + كمية + سعر الوحدة الكبيرة</p>
      </header>
      <form onSubmit={submit}>
        <div className="create-group-split-workspace">
          <aside className="create-group-sidebar">
            <div className="create-group-info-card">
              <h3 className="card-title">بيانات الفاتورة والمستند</h3>
              <div className="create-group-field">
                <label htmlFor="purchase-invoice-date">تاريخ الفاتورة</label>
                <input
                  id="purchase-invoice-date"
                  className="purchase-input"
                  type="date"
                  value={invoiceDate}
                  disabled={createGroup.isPending}
                  onChange={(event) => setInvoiceDate(event.target.value)}
                />
              </div>
              <div className="create-group-field">
                <label htmlFor="purchase-supplier-ref">رقم فاتورة المورد الدفترية (اختياري)</label>
                <input
                  id="purchase-supplier-ref"
                  className="purchase-input"
                  type="text"
                  placeholder="مثال: INV-9843"
                  value={supplierInvoiceRef}
                  disabled={createGroup.isPending}
                  onChange={(event) => setSupplierInvoiceRef(event.target.value)}
                />
              </div>
              <div className="create-group-actions" style={{ justifyContent: "stretch", marginTop: "8px" }}>
                <button
                  type="submit"
                  className="purchase-primary-btn"
                  style={{ width: "100%" }}
                  disabled={createGroup.isPending}
                >
                  {createGroup.isPending ? "جاري الحفظ..." : "حفظ مجموعة الشراء"}
                </button>
              </div>
            </div>
          </aside>

          <div className="create-group-main">
            <GroupLinesEditor lines={lines} onLinesChange={setLines} disabled={createGroup.isPending} />
            {(formError || createGroup.isError) && (
              <p className="purchase-form-error" role="alert">
                {formError || createGroup.error?.message || "تعذر إنشاء مجموعة الشراء"}
              </p>
            )}
            {created && (
              <div className="purchase-form-success" role="status">
                <span>تم إنشاء المجموعة{created.groupNo ? ` رقم ${created.groupNo}` : ""} بنجاح</span>
                <div className="purchase-form-success__actions">
                  {created.id && (
                    <button type="button" onClick={() => onCreated?.(created.id)}>
                      فتح التفاصيل
                    </button>
                  )}
                  <button type="button" onClick={() => setCreated(null)}>
                    إنشاء مجموعة جديدة
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </form>
    </section>
  );
}
