import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { PlusCircle, Trash2 } from "lucide-react";
import Input from "@/shared/components/Input/Input";
import Select from "@/shared/components/Select/Select";
import Button from "@/shared/components/Button/Button";
import { ConfirmAction, ConflictDialog, Money } from "@/shared/components";
import { isConflict } from "@/api/apiError";
import { queryKeys } from "@/api/queryKeys";
import { useDebounce } from "@/shared/hooks/useDebounce";
import { useMaterialDetailsQuery, useMaterialsScreen } from "@/modules/admin/inventory/hooks/inventory.queries";
import { useCreatePurchaseReturn } from "../hooks/return.mutations";
import {
  createReturnSchema,
  firstReturnFormError,
  RETURN_REASON_OPTIONS,
  RETURN_SETTLEMENT_OPTIONS,
} from "../schemas/return.schema";
import "./CreateReturnForm.css";

const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());

const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("ar-EG");
};

const hasStock = (batch) => Number(batch?.remainingQuantitySmall ?? 0) > 0;

const newLine = (key) => ({
  key,
  materialId: "",
  materialName: "",
  batchId: "",
  expectedBatchVersion: 0,
  quantityLarge: "",
  estimatedUnitCostLarge: 0,
  maxQuantityLarge: null,
  reasonCode: "DAMAGED",
  reason: "",
});

function ReturnLineRow({
  line,
  index,
  canRemove,
  sharedMaterials = [],
  selectedSupplierId = "",
  onChange,
  onRemove,
}) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search.trim(), 400);
  // RET-C04: Only trigger per-row query when user types a custom search; otherwise reuse parent sharedMaterials
  const materialsQuery = useMaterialsScreen(
    { page: 1, limit: 25, search: debouncedSearch },
    { enabled: Boolean(debouncedSearch) }
  );
  const rawMaterials = debouncedSearch ? materialsQuery.data?.materials || [] : sharedMaterials;
  // RET-U07: Filter materials by selected supplier in header when chosen
  const materials = selectedSupplierId
    ? rawMaterials.filter(
        (m) =>
          String(m.supplier?.id || m.supplierId || "") === String(selectedSupplierId) ||
          String(m.id) === String(line.materialId)
      )
    : rawMaterials;

  const materialOptions = materials.map((item) => ({ value: String(item.id), label: item.name }));
  if (line.materialId && !materialOptions.some((option) => option.value === line.materialId)) {
    materialOptions.unshift({ value: line.materialId, label: line.materialName || line.materialId });
  }
  const detailsQuery = useMaterialDetailsQuery(line.materialId || undefined);
  const materialDetail = detailsQuery.data?.material;
  const conversionFactor = Number(materialDetail?.conversionFactor || 1) || 1;
  const allBatches = detailsQuery.data?.batches?.items || [];
  const batches = allBatches.filter((b) => {
    if (!hasStock(b)) return false;
    if (selectedSupplierId && b.supplier?.id && String(b.supplier.id) !== String(selectedSupplierId)) {
      return false;
    }
    return true;
  });
  const selectedBatch = allBatches.find((batch) => String(batch.id) === String(line.batchId));

  // Hydrate expectedBatchVersion, unit cost, and maxQuantityLarge automatically for prefilled quick-returns or after refetch
  useEffect(() => {
    if (!selectedBatch || !line.batchId) return;
    const remSmall = Number(selectedBatch.remainingQuantitySmall || 0);
    const remVal = Number(selectedBatch.remainingInventoryValue || 0);
    const unitCostSmall = remSmall > 0 ? remVal / remSmall : 0;
    const unitCostLarge = unitCostSmall * conversionFactor;
    const maxLarge = remSmall > 0 ? remSmall / conversionFactor : 0;
    const batchVersion = Number(selectedBatch.version ?? 0);
    if (
      line.expectedBatchVersion !== batchVersion ||
      Math.abs(Number(line.estimatedUnitCostLarge || 0) - unitCostLarge) > 0.0001 ||
      line.maxQuantityLarge !== maxLarge
    ) {
      onChange({
        expectedBatchVersion: batchVersion,
        estimatedUnitCostLarge: unitCostLarge,
        maxQuantityLarge: maxLarge,
      });
    }
  }, [selectedBatch, conversionFactor, line.batchId, line.expectedBatchVersion, line.estimatedUnitCostLarge, line.maxQuantityLarge]);
  const batchOptions = batches.map((batch) => ({
    value: String(batch.id),
    label: `#${batch.batchNumber || String(batch.id).slice(-6)} — متاح ${batch.remainingQuantitySmall} (صغيرة)`,
  }));
  if (line.batchId && !batchOptions.some((option) => option.value === String(line.batchId))) {
    batchOptions.unshift({ value: String(line.batchId), label: `دفعة #${String(line.batchId).slice(-6)}` });
  }

  // RET-U13: Real-time row validation when entered quantity exceeds batch stock
  const maxLargeForBatch = selectedBatch
    ? Number(selectedBatch.remainingQuantitySmall || 0) / conversionFactor
    : null;
  const enteredQty = Number(line.quantityLarge || 0);
  const exceedsBatchStock =
    maxLargeForBatch !== null && enteredQty > 0 && enteredQty > maxLargeForBatch + 1e-6;

  let hint;
  if (!line.materialId) hint = "اختر المادة لعرض دفعاتها المتاحة.";
  else if (detailsQuery.isLoading) hint = "جاري تحميل الدفعات...";
  else if (detailsQuery.isError) hint = "تعذر تحميل الدفعات.";
  else if (batches.length === 0) hint = "لا توجد دفعات متاحة لهذه المادة.";
  else if (selectedBatch)
    hint = `الدفعة #${selectedBatch.batchNumber || "—"} — المتاح (صغيرة): ${selectedBatch.remainingQuantitySmall} (≈ ${maxLargeForBatch?.toFixed(2)} كبيرة) — الصلاحية: ${formatDate(selectedBatch.expiryOn)}`;
  else hint = "اختر الدفعة — تظهر فقط الدفعات التي بها مخزون.";

  return (
    <fieldset className="return-line">
      <legend className="return-line__head">
        <span>البند {index + 1}</span>
        {canRemove && (
          <button type="button" className="return-line__remove" onClick={onRemove} aria-label={`حذف البند ${index + 1}`}>
            <Trash2 size={16} /> حذف
          </button>
        )}
      </legend>
      <div className="return-line__grid">
        <Input
          label="بحث عن مادة"
          name={`material-search-${line.key}`}
          placeholder="اكتب اسم المادة"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          label="المادة"
          name={`material-${line.key}`}
          value={line.materialId}
          onChange={(event) => {
            const selected = materials.find((item) => String(item.id) === event.target.value);
            onChange({
              materialId: event.target.value,
              materialName: selected ? selected.name : "",
              batchId: "",
              expectedBatchVersion: 0,
              estimatedUnitCostLarge: 0,
              maxQuantityLarge: null,
            });
          }}
          options={materialOptions}
          placeholder={materialsQuery.isLoading ? "جاري تحميل المواد..." : "اختر المادة"}
          required
        />
        <Select
          label="الدفعة (المتاح فقط)"
          name={`batch-${line.key}`}
          value={line.batchId}
          onChange={(event) => {
            const selected = allBatches.find((batch) => String(batch.id) === event.target.value);
            const remSmall = Number(selected?.remainingQuantitySmall || 0);
            const remVal = Number(selected?.remainingInventoryValue || 0);
            const unitCostSmall = remSmall > 0 ? remVal / remSmall : 0;
            const unitCostLarge = unitCostSmall * conversionFactor;
            onChange({
              batchId: event.target.value,
              expectedBatchVersion: Number(selected?.version ?? 0),
              estimatedUnitCostLarge: unitCostLarge,
              maxQuantityLarge: remSmall > 0 ? remSmall / conversionFactor : null,
            });
          }}
          options={batchOptions}
          placeholder={detailsQuery.isLoading ? "جاري تحميل الدفعات..." : "اختر الدفعة"}
          required
          disabled={!line.materialId || detailsQuery.isLoading}
        />
        <Input
          label="الكمية (كبيرة)"
          name={`quantity-${line.key}`}
          type="number"
          min="0.000001"
          step="any"
          placeholder="مثال: 2.5"
          required
          value={line.quantityLarge}
          onChange={(event) => onChange({ quantityLarge: event.target.value })}
        />
        <Select
          label="تصنيف سبب الإرجاع"
          name={`reason-code-${line.key}`}
          value={line.reasonCode || "DAMAGED"}
          options={RETURN_REASON_OPTIONS}
          onChange={(event) => {
            const code = event.target.value;
            const found = RETURN_REASON_OPTIONS.find((o) => o.value === code);
            onChange({
              reasonCode: code,
              ...(!line.reason && found && code !== "OTHER" ? { reason: found.label } : {}),
            });
          }}
        />
        <Input
          label="تفاصيل سبب الإرجاع"
          name={`reason-${line.key}`}
          placeholder="3 أحرف على الأقل"
          required
          value={line.reason}
          onChange={(event) => onChange({ reason: event.target.value })}
        />
      </div>
      <p className="return-line__hint">{hint}</p>
      {/* RET-U13: Immediate row-level stock overflow warning */}
      {exceedsBatchStock && (
        <p className="return-form__error" role="alert">
          ⚠️ الكمية المدخلة ({line.quantityLarge}) تتجاوز الرصيد المتاح في هذه الدفعة ({maxLargeForBatch.toFixed(2)} وحدة كبيرة).
        </p>
      )}
      {materialsQuery.isError && <p className="return-form__error" role="alert">تعذر تحميل المواد.</p>}
    </fieldset>
  );
}

export default function CreateReturnForm({ prefilledItem = null, onCreated }) {
  const queryClient = useQueryClient();
  const keySeq = useRef(2);
  // RET-C04: Shared initial materials list lifted to form level to avoid N+1 duplicate requests
  const baseMaterialsQuery = useMaterialsScreen({ page: 1, limit: 100 });
  const sharedMaterials = baseMaterialsQuery.data?.materials || [];

  // RET-U07: Extract unique suppliers from available materials for header supplier selector
  const supplierOptions = [];
  const seenSuppliers = new Set();
  for (const m of sharedMaterials) {
    const sId = m.supplier?.id || m.supplierId;
    const sName = m.supplier?.name || m.supplierName;
    if (sId && sName && !seenSuppliers.has(String(sId))) {
      seenSuppliers.add(String(sId));
      supplierOptions.push({ value: String(sId), label: sName });
    }
  }

  const [returnDate, setReturnDate] = useState(today);
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [settlementType, setSettlementType] = useState("DEBT_DEDUCTION");
  const [refundMethod, setRefundMethod] = useState("CASH");
  const [restockingFee, setRestockingFee] = useState("");
  const [vendorCreditNoteRef, setVendorCreditNoteRef] = useState("");
  const [rmaNumber, setRmaNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState(() => [
    prefilledItem
      ? {
          ...newLine("1"),
          materialId: prefilledItem.materialId || "",
          materialName: prefilledItem.materialName || "",
          batchId: prefilledItem.batchId || "",
          quantityLarge: prefilledItem.quantityLarge || "1",
          reasonCode: "DAMAGED",
          reason: "تالف مصنعي / عبوة متضررة",
        }
      : newLine("1"),
  ]);
  const [validationError, setValidationError] = useState("");
  const mutation = useCreatePurchaseReturn({
    onSuccess: () => {
      resetForm();
      onCreated?.();
    },
  });

  const updateLine = (key, patch) => {
    mutation.resetAttempt();
    setValidationError("");
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const addLine = () => {
    if (lines.length >= 50) return;
    mutation.resetAttempt();
    setValidationError("");
    setLines((current) => [...current, newLine(String(keySeq.current++))]);
  };

  // RET-U14: Keyboard shortcut Alt+N to add a new return line rapidly
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.altKey && (event.key === "n" || event.key === "N" || event.key === "ى")) {
        event.preventDefault();
        addLine();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  const removeLine = (key) => {
    if (lines.length <= 1) return;
    mutation.resetAttempt();
    setValidationError("");
    setLines((current) => current.filter((line) => line.key !== key));
  };

  const resetForm = () => {
    mutation.resetAttempt();
    setValidationError("");
    setReturnDate(today());
    setSelectedSupplierId("");
    setSettlementType("DEBT_DEDUCTION");
    setRefundMethod("CASH");
    setRestockingFee("");
    setVendorCreditNoteRef("");
    setRmaNumber("");
    setNotes("");
    setLines([newLine(String(keySeq.current++))]);
  };

  // RET-U06: Live Totals Calculation
  const totalQuantityLarge = lines.reduce((sum, l) => sum + (Number(l.quantityLarge) || 0), 0);
  const estimatedInventoryTotal = lines.reduce(
    (sum, l) => sum + (Number(l.quantityLarge) || 0) * (Number(l.estimatedUnitCostLarge) || 0),
    0
  );
  const feeNum = Number(restockingFee || 0) || 0;
  const estimatedNetRefund = Math.max(0, estimatedInventoryTotal - feeNum);

  const buildPayload = () => ({
    returnDate,
    ...(selectedSupplierId ? { supplierId: selectedSupplierId } : {}),
    settlementType,
    refundMethod: settlementType === "CASH_REFUND" ? refundMethod : "CREDIT_NOTE",
    ...(String(restockingFee || "").trim() ? { restockingFee: String(restockingFee).trim() } : {}),
    ...(vendorCreditNoteRef.trim() ? { vendorCreditNoteRef: vendorCreditNoteRef.trim() } : {}),
    ...(rmaNumber.trim() ? { rmaNumber: rmaNumber.trim() } : {}),
    notes: notes.trim() ? notes.trim() : undefined,
    items: lines.map((line) => ({
      batchId: String(line.batchId),
      quantityLarge: String(line.quantityLarge).trim(),
      reasonCode: line.reasonCode || "OTHER",
      reason: String(line.reason).trim(),
      expectedBatchVersion: Number(line.expectedBatchVersion ?? 0),
    })),
  });

  const handleConfirm = async () => {
    const incomplete = lines.findIndex(
      (line) => !line.materialId || !line.batchId || !String(line.quantityLarge).trim() || !String(line.reason).trim(),
    );
    if (incomplete >= 0) {
      const message = `أكمل بيانات البند رقم ${incomplete + 1} (المادة والدفعة والكمية والسبب)`;
      setValidationError(message);
      throw new Error(message);
    }
    const overflowIdx = lines.findIndex(
      (l) => l.maxQuantityLarge !== null && Number(l.quantityLarge || 0) > l.maxQuantityLarge + 1e-6
    );
    if (overflowIdx >= 0) {
      const message = `كمية البند رقم ${overflowIdx + 1} تتجاوز الرصيد المتاح في الدفعة`;
      setValidationError(message);
      throw new Error(message);
    }
    const parsed = createReturnSchema.safeParse(buildPayload());
    if (!parsed.success) {
      const message = firstReturnFormError(parsed);
      setValidationError(message);
      throw new Error(message);
    }
    setValidationError("");
    await mutation.mutateAsync(parsed.data);
  };

  const conflict = mutation.isError && isConflict(mutation.error);

  return (
    <div className="return-form">
      <div className="return-form__head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
        <div>
          <h2 className="return-form__title">إنشاء مرتجع مشتريات</h2>
          {/* RET-U10: Accurate guidance explaining restocking fee / price variance and accounting Void reversal */}
          <p className="return-form__hint">
            يخصم المرتجع من رصيد الدفعة بالقيمة المخزنية مع دعم رسوم إعادة التخزين وفروق الأسعار، ويمكن إلغاؤه لاحقاً عبر الإلغاء المحاسبي المعكوس (Void).
          </p>
        </div>
        <span style={{ fontSize: "11.5px", padding: "4px 8px", background: "#f8f3ed", border: "1px solid #ede3da", color: "#6c5d53", fontWeight: 700 }}>
          اختصار سريع: Alt + N لإضافة بند جديد
        </span>
      </div>
      <div className="create-return-split-workspace">
        <aside className="create-return-sidebar">
          <div className="create-return-sidebar-card">
            <h3 className="card-title">بيانات ومحددات المرتجع</h3>
            <Input
              label="تاريخ المرتجع"
              name="returnDate"
              type="date"
              required
              value={returnDate}
              onChange={(event) => { mutation.resetAttempt(); setValidationError(""); setReturnDate(event.target.value); }}
            />
            {/* RET-U07: Supplier Header Filter to prevent mixing suppliers */}
            <Select
              label="المورد المستهدف"
              name="supplierId"
              value={selectedSupplierId}
              options={[{ value: "", label: "كل الموردين (تحديد تلقائي)" }, ...supplierOptions]}
              onChange={(event) => {
                mutation.resetAttempt();
                setValidationError("");
                setSelectedSupplierId(event.target.value);
              }}
            />
            <Select
              label="التسوية المالية"
              name="settlementType"
              value={settlementType}
              options={RETURN_SETTLEMENT_OPTIONS}
              onChange={(event) => { mutation.resetAttempt(); setValidationError(""); setSettlementType(event.target.value); }}
            />
            {settlementType === "CASH_REFUND" && (
              <Select
                label="وسيلة الاسترداد"
                name="refundMethod"
                value={refundMethod}
                options={[
                  { value: "CASH", label: "نقدي للدرج (Cash Drawer)" },
                  { value: "BANK_TRANSFER", label: "تحويل بنكي (Bank Transfer)" },
                  { value: "INSTAPAY", label: "إنستا باي (InstaPay)" },
                  { value: "WALLET", label: "محفظة إلكترونية (Wallet)" },
                ]}
                onChange={(event) => { mutation.resetAttempt(); setValidationError(""); setRefundMethod(event.target.value); }}
              />
            )}
            <Input
              label="رسوم إعادة التخزين (اختياري)"
              name="restockingFee"
              type="number"
              min="0"
              step="any"
              placeholder="0.00"
              value={restockingFee}
              onChange={(event) => { mutation.resetAttempt(); setValidationError(""); setRestockingFee(event.target.value); }}
            />
            <Input
              label="رقم إشعار خصم المورد (Credit Note)"
              name="vendorCreditNoteRef"
              placeholder="CN-2026-991"
              value={vendorCreditNoteRef}
              onChange={(event) => { mutation.resetAttempt(); setValidationError(""); setVendorCreditNoteRef(event.target.value); }}
            />
            <Input
              label="رقم موافقة الإرجاع (RMA)"
              name="rmaNumber"
              placeholder="RMA-5501"
              value={rmaNumber}
              onChange={(event) => { mutation.resetAttempt(); setValidationError(""); setRmaNumber(event.target.value); }}
            />
            <Input
              label="ملاحظات"
              name="notes"
              placeholder="ملاحظات إضافية..."
              value={notes}
              onChange={(event) => { mutation.resetAttempt(); setValidationError(""); setNotes(event.target.value); }}
            />
          </div>
        </aside>

        <div className="create-return-main">
          {lines.map((line, index) => (
            <ReturnLineRow
              key={line.key}
              line={line}
              index={index}
              canRemove={lines.length > 1}
              sharedMaterials={sharedMaterials}
              selectedSupplierId={selectedSupplierId}
              onChange={(patch) => updateLine(line.key, patch)}
              onRemove={() => removeLine(line.key)}
            />
          ))}

          {/* RET-U06: Live Totals Bar */}
          <div className="return-form__live-totals" aria-label="ملخص إجماليات المرتجع اللحظي">
            <div><strong>عدد البنود:</strong> {lines.length}</div>
            <div><strong>إجمالي الكميات (كبيرة):</strong> {totalQuantityLarge.toFixed(2)}</div>
            <div><strong>القيمة المخزنية:</strong> <Money value={estimatedInventoryTotal.toFixed(2)} /></div>
            {feeNum > 0 && (
              <div><strong>رسوم إعادة التخزين:</strong> <Money value={feeNum.toFixed(2)} /></div>
            )}
            <div style={{ color: "#8b5a2b", fontWeight: 800 }}>
              <strong>صافي المسترد:</strong> <Money value={estimatedNetRefund.toFixed(2)} />
            </div>
          </div>

          <div className="return-form__actions">
            <Button type="button" variant="secondary" icon={PlusCircle} onClick={addLine} disabled={lines.length >= 50 || mutation.isPending}>
              إضافة بند (Alt+N)
            </Button>
            <ConfirmAction
              title="تأكيد المرتجع"
              message="سيتم خصم الكميات من المخزون وترحيل التسوية المالية لحساب المورد (مع إمكانية الإلغاء المحاسبي المعكوس Void عند الحاجة)."
              confirmLabel="تأكيد المرتجع النهائي"
              pending={mutation.isPending}
              onConfirm={handleConfirm}
            >
              تأكيد المرتجع
            </ConfirmAction>
            <Button type="button" variant="secondary" onClick={resetForm} disabled={mutation.isPending}>
              تصفير
            </Button>
          </div>
          {(validationError || (mutation.isError && !conflict)) && (
            <p className="return-form__error" role="alert">{validationError || mutation.error?.message || "تعذر إنشاء المرتجع"}</p>
          )}
          {mutation.isSuccess && <p className="return-form__success">تم إنشاء المرتجع بنجاح.</p>}
        </div>
      </div>
      <ConflictDialog
        open={conflict}
        onClose={mutation.resetAttempt}
        onReload={async () => {
          mutation.resetAttempt();
          await queryClient.invalidateQueries({ queryKey: queryKeys.materials.all });
        }}
        pending={false}
      />
    </div>
  );
}
