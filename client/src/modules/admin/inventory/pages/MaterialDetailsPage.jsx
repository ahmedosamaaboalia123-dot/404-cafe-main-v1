import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowRight,
  Boxes,
  Download,
  Info,
  Layers,
  MinusCircle,
  Pencil,
  Printer,
  Sparkles,
  UtensilsCrossed
} from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import SearchSelect from "@/shared/components/SearchSelect/SearchSelect";
import { useDirtyFormGuard } from "@/shared/hooks/useDirtyFormGuard";
import { ConflictDialog, Money } from "@/shared/components";
import { isConflict } from "@/api/apiError";
import { can } from "@/modules/auth/permissions/permission";
import { useAuthStore } from "@/store/authStore";
import { convertForDisplay, toSmallQuantityString } from "../adapters/inventory.adapter";
import {
  useMaterialDetailsQuery,
  useMaterialsScreen,
  useUnitsQuery
} from "../hooks/inventory.queries";
import {
  useReorderPriorities,
  useUpdateBatchExpiry,
  useUpdateMaterial,
  useWithdrawMaterial
} from "../hooks/inventory.mutations";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/api/queryKeys";
import { firstInventoryFormError, withdrawFormSchema } from "../schemas/inventory.schema";
import WithdrawnMaterialsTable from "../components/WithdrawnMaterialsTable";
import WithdrawConfirmModal from "../components/WithdrawConfirmModal";
import "./MaterialDetailsPage.css";

const dateValue = (value) => (value ? String(value).slice(0, 10) : "");
const today = () => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};
const formatDate = (value) => (value ? new Date(value).toLocaleDateString("ar-EG") : "—");

function GeneralEditor({
  material,
  supplierName,
  supplierOptions,
  unitOptions,
  largeUnitName,
  smallUnitName,
  onSaved,
  onReload,
  canUpdate
}) {
  const [form, setForm] = useState({
    name: material.name,
    sku: material.sku || "",
    barcode: material.barcode || "",
    category: material.category || "BEVERAGE_INGREDIENT",
    supplierId: material.supplierId || "",
    largeUnitId: material.largeUnitId,
    smallUnitId: material.smallUnitId,
    conversionFactor: material.conversionFactor,
    smallQuantityStep: material.smallQuantityStep,
    referenceLargeUnitPrice: material.referenceLargeUnitPrice ?? "",
    minStockLarge: convertForDisplay(material.minStockSmall, material.conversionFactor, "small-to-large"),
    expiryAlertDays: material.expiryAlertDays ?? ""
  });
  const [fieldErrors, setFieldErrors] = useState({});
  const [validationError, setValidationError] = useState("");
  const [supplierSearch, setSupplierSearch] = useState(supplierName || "");
  useEffect(() => {
    if (supplierName && !supplierSearch) setSupplierSearch(supplierName);
  }, [supplierName, supplierSearch]);
  const mutation = useUpdateMaterial(material.id, { onSuccess: onSaved });

  const initialForm = useMemo(
    () => ({
      name: material.name,
      sku: material.sku || "",
      barcode: material.barcode || "",
      category: material.category || "BEVERAGE_INGREDIENT",
      supplierId: material.supplierId || "",
      largeUnitId: material.largeUnitId,
      smallUnitId: material.smallUnitId,
      conversionFactor: material.conversionFactor,
      smallQuantityStep: material.smallQuantityStep,
      referenceLargeUnitPrice: material.referenceLargeUnitPrice ?? "",
      minStockLarge: convertForDisplay(material.minStockSmall, material.conversionFactor, "small-to-large"),
      expiryAlertDays: material.expiryAlertDays ?? ""
    }),
    [material]
  );

  const isDirty = Object.keys(initialForm).some((k) => String(form[k] ?? "") !== String(initialForm[k] ?? ""));
  useDirtyFormGuard(isDirty, "لديك تعديلات غير محفوظة في تفاصيل المادة، هل أنت متأكد من مغادرة الصفحة؟");

  if (!canUpdate) {
    return (
      <div className="sidebar-stats-list">
        <div className="stat-item">
          <span className="stat-label">اسم المادة:</span>
          <span className="stat-val">{material.name}</span>
        </div>
        <div className="stat-item">
          <span className="stat-label">كود الصنف (SKU):</span>
          <span className="stat-val">{material.sku || "—"}</span>
        </div>
        <div className="stat-item">
          <span className="stat-label">الحد الأدنى:</span>
          <span className="stat-val">
            {convertForDisplay(material.minStockSmall, material.conversionFactor, "small-to-large")}{" "}
            {largeUnitName}
          </span>
        </div>
        <div className="stat-item">
          <span className="stat-label">أيام التنبيه:</span>
          <span className="stat-val">{material.expiryAlertDays ?? "—"} يوم</span>
        </div>
      </div>
    );
  }

  const change = (event) => {
    mutation.resetAttempt();
    setValidationError("");
    const { name, value } = event.target;
    setForm((current) => {
      const next = { ...current, [name]: value };
      if (name === "largeUnitId" || name === "smallUnitId") {
        const large = unitOptions.find((unit) => String(unit.value) === String(next.largeUnitId));
        const small = unitOptions.find((unit) => String(unit.value) === String(next.smallUnitId));
        if (large?.kind === "CONTAINER") {
          // Dynamic container piece count
          next.conversionFactor = current.conversionFactor || "12";
        } else {
          const largeFactor = Number(large?.physicalFactor);
          const smallFactor = Number(small?.physicalFactor);
          if (largeFactor > 0 && smallFactor > 0) next.conversionFactor = String(largeFactor / smallFactor);
        }
      }
      return next;
    });
  };

  const submit = (event) => {
    event.preventDefault();
    const activeFactor = material.unitsLocked ? material.conversionFactor : form.conversionFactor;
    const minStockSmall = toSmallQuantityString(form.minStockLarge, activeFactor);
    if (minStockSmall == null) {
      setValidationError("راجع الحد الأدنى ومعامل التحويل");
      return;
    }
    if (Number(form.minStockLarge) > 0 && Number(minStockSmall) === 0) {
      setValidationError("الحد الأدنى صغير جدًا مقارنة بالوحدة المختارة");
      return;
    }
    const parsed = {
      name: form.name.trim(),
      sku: form.sku.trim() || undefined,
      barcode: form.barcode.trim() || undefined,
      category: form.category,
      minStockSmall,
      expiryAlertDays: form.expiryAlertDays === "" ? undefined : Number(form.expiryAlertDays),
      expectedVersion: material.version
    };
    if (!material.unitsLocked) {
      Object.assign(parsed, {
        supplierId: form.supplierId ? String(form.supplierId) : undefined,
        largeUnitId: String(form.largeUnitId),
        smallUnitId: String(form.smallUnitId),
        conversionFactor: String(form.conversionFactor),
        smallQuantityStep: String(form.smallQuantityStep)
      });
    }
    if (String(form.referenceLargeUnitPrice).trim()) {
      parsed.referenceLargeUnitPrice = String(form.referenceLargeUnitPrice);
    }
    if (parsed.name.length < 2) {
      setValidationError("اسم المادة لا يقل عن حرفين");
      return;
    }
    mutation.mutate(parsed);
  };

  return (
    <>
      <form className="edit-form-grid" onSubmit={submit}>
        <div className="edit-field">
          <label>اسم المادة *</label>
          <input className="mat-input" name="name" value={form.name} onChange={change} required />
        </div>
        <div className="edit-field" style={{ borderRadius: 0 }}>
          <label>المورد {material.unitsLocked ? "(مقفل)" : ""}</label>
          {material.unitsLocked ? (
            <input className="mat-input" value={supplierName || material.supplierId || "—"} readOnly style={{ borderRadius: 0 }} />
          ) : (
            <SearchSelect
              id="material-details-supplier-select"
              label=""
              value={form.supplierId}
              search={supplierSearch}
              onSearch={setSupplierSearch}
              onSelect={(option) => {
                const selectedVal = typeof option === "object" ? option?.value ?? "" : String(option ?? "");
                const selectedLabel = typeof option === "object" ? option?.label ?? "" : "";
                setSupplierSearch(selectedLabel);
                change({ target: { name: "supplierId", value: selectedVal } });
              }}
              options={[
                { value: "", label: "(بدون مورد - مادة داخلية)", description: "" },
                ...supplierOptions
                  .filter((item) => !supplierSearch.trim() || item.name.toLowerCase().includes(supplierSearch.trim().toLowerCase()))
                  .map((item) => ({
                    value: String(item.id),
                    label: item.name,
                    description: `كود المورد: ${String(item.id).slice(-6)}`
                  }))
              ]}
              placeholder="ابحث واختر المورد"
            />
          )}
        </div>
        <div className="edit-field">
          <label>الوحدة الكبيرة {material.unitsLocked ? "(مقفل)" : ""}</label>
          {material.unitsLocked ? (
            <input className="mat-input" value={largeUnitName || material.largeUnitId} readOnly />
          ) : (
            <select className="mat-input" name="largeUnitId" value={form.largeUnitId} onChange={change}>
              {unitOptions.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="edit-field">
          <label>معامل التحويل {material.unitsLocked ? "(مقفل)" : ""}</label>
          <input
            className="mat-input"
            name="conversionFactor"
            value={form.conversionFactor}
            readOnly={material.unitsLocked}
            onChange={change}
            required
          />
        </div>
        <div className="edit-field">
          <label>الحد الأدنى (كبيرة) *</label>
          <input
            className="mat-input"
            name="minStockLarge"
            type="number"
            min="0"
            step="any"
            value={form.minStockLarge}
            onChange={change}
            required
          />
        </div>
        <div className="edit-field">
          <label>التنبيه قبل الصلاحية (أيام)</label>
          <input
            className="mat-input"
            name="expiryAlertDays"
            type="number"
            min="0"
            value={form.expiryAlertDays}
            onChange={change}
          />
        </div>
        <div>
          <button className="btn-save-edit" disabled={mutation.isPending}>
            {mutation.isPending ? "جاري الحفظ..." : "حفظ التعديلات"}
          </button>
        </div>
        {(validationError || mutation.isError) && !isConflict(mutation.error) && (
          <p className="form-api-error grid-message" role="alert" style={{ color: "#b91c1c" }}>
            {validationError || mutation.error?.message}
          </p>
        )}
      </form>
      <ConflictDialog
        open={mutation.isError && isConflict(mutation.error)}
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

// INV-U21: Form with Confirm Guard Modal
function WithdrawForm({ materialId, materialName, largeUnitName, batches, conversionFactor, canWithdraw }) {
  const [form, setForm] = useState({
    batchId: "",
    quantityLarge: "",
    reason: "",
    occurredOn: today()
  });
  const [validationError, setValidationError] = useState("");
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);

  const mutation = useWithdrawMaterial(materialId, {
    onSuccess: () => {
      setForm({ batchId: "", quantityLarge: "", reason: "", occurredOn: today() });
      setValidationError("");
      setIsConfirmOpen(false);
    }
  });

  if (!canWithdraw) return null;
  const selectedBatch = batches.find((item) => String(item.id) === String(form.batchId));

  const handlePreSubmit = (event) => {
    event.preventDefault();
    const parsed = withdrawFormSchema.safeParse({
      ...form,
      expectedBatchVersion: Number(selectedBatch?.version ?? 0)
    });
    if (!parsed.success) {
      setValidationError(firstInventoryFormError(parsed));
      return;
    }
    setValidationError("");
    setIsConfirmOpen(true);
  };

  const handleConfirmed = () => {
    const parsed = withdrawFormSchema.safeParse({
      ...form,
      expectedBatchVersion: Number(selectedBatch?.version ?? 0)
    });
    if (parsed.success) {
      mutation.mutate(parsed.data);
    }
  };

  return (
    <section className="mat-general-card">
      <div className="mat-card-header">
        <div className="mat-card-title">
          <MinusCircle size={17} color="#b91c1c" />
          <span>سحب يدوي وإهلاك من المخزون</span>
        </div>
      </div>
      <form
        className="edit-form-grid"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}
        onSubmit={handlePreSubmit}
      >
        <div className="edit-field">
          <label>الدفعة *</label>
          <select
            className="mat-input"
            value={form.batchId}
            onChange={(event) => {
              mutation.resetAttempt();
              setValidationError("");
              setForm((current) => ({ ...current, batchId: event.target.value }));
            }}
            required
          >
            <option value="">اختر الدفعة</option>
            {batches
              .filter((item) => Number(item.remainingQuantitySmall) > 0)
              .map((item) => (
                <option value={item.id} key={item.id}>
                  #{item.batchNumber || item.id} — متاح{" "}
                  {convertForDisplay(item.remainingQuantitySmall, conversionFactor, "small-to-large")}{" "}
                  (كبيرة)
                </option>
              ))}
          </select>
        </div>
        <div className="edit-field">
          <label>الكمية (بالكبيرة) *</label>
          <input
            className="mat-input"
            type="number"
            min="0.000001"
            step="any"
            value={form.quantityLarge}
            onChange={(event) => {
              mutation.resetAttempt();
              setValidationError("");
              setForm((current) => ({ ...current, quantityLarge: event.target.value }));
            }}
            required
          />
        </div>
        <div className="edit-field">
          <label>تاريخ السحب *</label>
          <input
            className="mat-input"
            type="date"
            value={form.occurredOn}
            onChange={(event) => {
              mutation.resetAttempt();
              setValidationError("");
              setForm((current) => ({ ...current, occurredOn: event.target.value }));
            }}
            required
          />
        </div>
        <div className="edit-field">
          <label>سبب السحب والهدر *</label>
          <input
            className="mat-input"
            placeholder="مثال: معايرة البار، هدر وسكب، إعدام صلاحية"
            value={form.reason}
            onChange={(event) => {
              mutation.resetAttempt();
              setValidationError("");
              setForm((current) => ({ ...current, reason: event.target.value }));
            }}
            required
          />
        </div>
        <div style={{ display: "flex", alignItems: "flex-end" }}>
          <button
            type="submit"
            className="btn-save-edit"
            style={{ background: "#b91c1c", borderColor: "#991b1b" }}
            disabled={mutation.isPending}
          >
            {mutation.isPending ? "جاري الخصم..." : "مراجعة وتأكيد السحب"}
          </button>
        </div>
        {(validationError || mutation.isError) && !isConflict(mutation.error) && (
          <p className="form-api-error grid-message" role="alert" style={{ color: "#b91c1c" }}>
            {validationError || mutation.error?.message}
          </p>
        )}
      </form>

      <WithdrawConfirmModal
        isOpen={isConfirmOpen}
        onClose={() => setIsConfirmOpen(false)}
        onConfirm={handleConfirmed}
        materialName={materialName}
        batchNumber={selectedBatch?.batchNumber}
        quantityLarge={form.quantityLarge}
        largeUnitName={largeUnitName}
        reason={form.reason}
        isPending={mutation.isPending}
      />

      <ConflictDialog
        open={mutation.isError && isConflict(mutation.error)}
        onClose={mutation.resetAttempt}
        onReload={async () => {
          mutation.resetAttempt();
        }}
        pending={false}
      />
    </section>
  );
}

function BatchExpiryEditor({ materialId, batch, onSaved }) {
  const [value, setValue] = useState(dateValue(batch.expiryOn));
  const mutation = useUpdateBatchExpiry(materialId, batch.id, { onSuccess: onSaved });
  return (
    <div className="batch-expiry-editor">
      <input
        aria-label={`تاريخ صلاحية الدفعة ${batch.batchNumber || batch.id}`}
        type="date"
        className="mat-input batch-expiry-input"
        value={value}
        disabled={mutation.isPending}
        onChange={(event) => {
          mutation.resetAttempt();
          const next = event.target.value;
          setValue(next);
          mutation.mutate({ expectedBatchVersion: Number(batch.version ?? 0), expiryOn: next || undefined });
        }}
      />
      {mutation.isPending && <span className="batch-expiry-saving">حفظ...</span>}
      {mutation.isError && !isConflict(mutation.error) && (
        <span className="form-api-error" role="alert">
          {mutation.error?.message}
        </span>
      )}
      <ConflictDialog
        open={mutation.isError && isConflict(mutation.error)}
        onClose={mutation.resetAttempt}
        onReload={async () => {
          mutation.resetAttempt();
          await onSaved?.();
        }}
        pending={false}
      />
    </div>
  );
}

export default function MaterialDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const permissions = useAuthStore((state) => state.permissions);
  const query = useMaterialDetailsQuery(id);
  const reorder = useReorderPriorities(id);

  const canManage = can(permissions, "inventory.manage");
  const canWithdraw = can(permissions, "inventory.withdraw");
  const canPriorities = can(permissions, "inventory.priorities");
  const queryClient = useQueryClient();

  // INV-F11 & INV-C17: Realtime room subscription for specific material updates
  useRealtimeRoom({
    scope: `inventory:material:${id}`,
    rooms: [`material:${id}`, "admin:inventory"],
    enabled: Boolean(id),
    onEvent: (event) => {
      const relevant = [
        "material.updated",
        "material.archived",
        "material.prepared",
        "batch.created",
        "batch.expiryUpdated",
        "batch.prioritiesUpdated",
        "inventory.stockChanged"
      ];
      if (relevant.includes(event?.type)) {
        queryClient.invalidateQueries({ queryKey: queryKeys.materials.detail(id) });
        queryClient.invalidateQueries({ queryKey: ["withdrawals"] });
      }
    }
  });

  const material = query.data?.material;
  const stockSummary = query.data?.stockSummary;
  const affectedProducts = query.data?.affectedProducts || [];
  const lastPurchasePrice = material?.lastPurchasePrice ?? null;
  const batches = useMemo(
    () => [...(query.data?.batches?.items || [])].sort((a, b) => Number(a.salePriority) - Number(b.salePriority)),
    [query.data]
  );

  const unitsQuery = useUnitsQuery();
  const screenQuery = useMaterialsScreen({ page: 1, limit: 1 });

  const unitNameOf = useMemo(() => {
    const map = new Map((unitsQuery.data || []).map((unit) => [String(unit.value), unit.label]));
    return (unitId) => map.get(String(unitId || "")) || "";
  }, [unitsQuery.data]);

  const supplierNameOf = useMemo(() => {
    const map = new Map(
      (screenQuery.data?.filters?.suppliers || []).map((supplier) => [String(supplier.id), supplier.name])
    );
    return (supplierId) => map.get(String(supplierId || "")) || "";
  }, [screenQuery.data]);

  const refetch = () => query.refetch();

  const changePriority = (batchId, nextPriority) => {
    if (!material || reorder.isPending) return;
    const ordered = batches.map((item) => String(item.id));
    const currentIndex = ordered.indexOf(String(batchId));
    const targetIndex = Number(nextPriority) - 1;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= ordered.length || currentIndex === targetIndex) return;
    const [moved] = ordered.splice(currentIndex, 1);
    ordered.splice(targetIndex, 0, moved);
    reorder.mutate({ expectedPriorityVersion: Number(material.priorityVersion ?? 0), orderedBatchIds: ordered });
  };

  // Print Stock Card (INV-U11)
  const handlePrintCard = () => {
    window.print();
  };

  if (query.isLoading) return <div className="data-state">جاري التحميل...</div>;
  if (query.isError || !material) return <div className="data-state data-state--error">تعذر تحميل بيانات المادة.</div>;

  return (
    <div className="material-details-page">
      <PageHeader
        title={`كارت الصنف: ${material.name}`}
        breadcrumbs={["المخزون", "تفاصيل المادة", material.name]}
        icon={Boxes}
      />

      <div className="material-details-container">
        {/* Top Header Controls */}
        <div className="details-top-bar">
          <button className="btn-back-header" onClick={() => navigate("/admin/inventory")}>
            <ArrowRight size={15} />
            <span>رجوع لقائمة المخزون</span>
          </button>

          <div className="details-top-actions">
            <button type="button" className="btn-top-action" onClick={handlePrintCard}>
              <Printer size={15} />
              <span>طباعة كارت الصنف (Print CSS)</span>
            </button>
          </div>
        </div>

        {/* 2-Column Pro Split View (INV-U03) */}
        <div className="pro-split-layout">
          {/* Left / Sidebar Column: Material Profile, Units & Connected Recipes */}
          <aside className="pro-split-sidebar">
            <section className="mat-general-card">
              <div className="mat-card-header">
                <div className="mat-card-title">
                  <Info size={16} />
                  <span>بطاقة المادة والتكويد</span>
                </div>
              </div>
              <GeneralEditor
                key={material.version ?? 0}
                material={material}
                supplierName={supplierNameOf(material.supplierId)}
                supplierOptions={screenQuery.data?.filters?.suppliers || []}
                unitOptions={unitsQuery.data || []}
                largeUnitName={unitNameOf(material.largeUnitId)}
                smallUnitName={unitNameOf(material.smallUnitId)}
                canUpdate={canManage}
                onSaved={refetch}
                onReload={refetch}
              />
            </section>

            {/* Quick Stock Summary */}
            <section className="mat-general-card">
              <div className="mat-card-header">
                <div className="mat-card-title">
                  <Boxes size={16} />
                  <span>ملخص الرصيد اللحظي</span>
                </div>
              </div>
              <div className="sidebar-stats-list">
                <div className="stat-item">
                  <span className="stat-label">المخزون (الوحدة الكبيرة):</span>
                  <strong className="stat-val primary">{stockSummary?.stockLarge ?? "0"}</strong>
                </div>
                <div className="stat-item">
                  <span className="stat-label">المخزون (الوحدة الصغيرة):</span>
                  <span className="stat-val">{stockSummary?.stockSmall ?? "0"}</span>
                </div>
                <div className="stat-item">
                  <span className="stat-label">آخر سعر شراء للكبيرة:</span>
                  <span className="stat-val">
                    {lastPurchasePrice == null ? "—" : <Money value={lastPurchasePrice} />}
                  </span>
                </div>
                <div className="stat-item">
                  <span className="stat-label">أقرب تاريخ صلاحية:</span>
                  <span className="stat-val">{formatDate(material.nextExpiry)}</span>
                </div>
              </div>
            </section>

            {/* Connected Recipes Section (INV-U23) */}
            <section className="mat-general-card">
              <div className="mat-card-header">
                <div className="mat-card-title">
                  <UtensilsCrossed size={16} />
                  <span>الوصفات والمنتجات المرتبطة</span>
                </div>
              </div>
              {affectedProducts.length > 0 ? (
                <table className="connected-recipes-table">
                  <thead>
                    <tr>
                      <th>المنتج</th>
                      <th>الحجم</th>
                    </tr>
                  </thead>
                  <tbody>
                    {affectedProducts.map((p, i) => (
                      <tr key={i}>
                        <td>{p.productName || p.name}</td>
                        <td>{p.sizeName || "افتراضي"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p style={{ margin: 0, fontSize: "12px", color: "#6b7280" }}>
                  لا توجد منتجات منيو مرتبطة بهذه الخامة حالياً.
                </p>
              )}
            </section>
          </aside>

          {/* Right / Main Workspace Column: Batches & Movements */}
          <section className="pro-split-workspace">
            {/* Batches & FIFO Priority */}
            <section className="mat-general-card">
              <div className="mat-card-header">
                <div className="mat-card-title">
                  <Layers size={16} />
                  <span>الدفعات وأولوية الصرف والـ FIFO</span>
                </div>
                <small style={{ color: "#6b7280", fontSize: "11px" }}>
                  الأولوية 1 تُسحب أولاً تلقائياً عند طلبات البيع
                </small>
              </div>
              {reorder.isError && (
                <p className="form-api-error" role="alert" style={{ color: "#b91c1c", margin: "0 0 8px" }}>
                  {reorder.error?.message || "تعذر تحديث أولوية الدفعات"}
                </p>
              )}

              <div className="table-responsive">
                <table className="batches-table">
                  <thead>
                    <tr>
                      <th>الدفعة</th>
                      <th>الكمية الافتتاحية</th>
                      <th>الرصيد المتبقي</th>
                      <th>القيمة المتبقية</th>
                      <th>تاريخ الورود</th>
                      <th>الصلاحية</th>
                      <th>أولوية السحب</th>
                      <th>الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.length ? (
                      batches.map((item) => (
                        <tr key={item.id}>
                          <td>#{item.batchNumber || item.id.slice(-6)}</td>
                          <td>
                            {convertForDisplay(item.initialQuantitySmall, material.conversionFactor, "small-to-large")}
                          </td>
                          <td style={{ fontWeight: 700, color: "#111827" }}>
                            {convertForDisplay(item.remainingQuantitySmall, material.conversionFactor, "small-to-large")}
                          </td>
                          <td>
                            <Money value={item.remainingInventoryValue} />
                          </td>
                          <td>{formatDate(item.receivedOn)}</td>
                          <td>
                            {canManage ? (
                              <BatchExpiryEditor
                                key={item.version}
                                materialId={material.id}
                                batch={item}
                                onSaved={refetch}
                              />
                            ) : (
                              formatDate(item.expiryOn)
                            )}
                          </td>
                          <td>
                            {canPriorities ? (
                              <select
                                aria-label={`أولوية سحب الدفعة ${item.batchNumber || item.id}`}
                                className="priority-select"
                                value={Number(item.salePriority)}
                                disabled={reorder.isPending}
                                onChange={(event) => changePriority(item.id, event.target.value)}
                              >
                                {batches.map((_, index) => (
                                  <option value={index + 1} key={index + 1}>
                                    {index + 1}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              item.salePriority
                            )}
                          </td>
                          <td>
                            <span
                              className={`stock-status ${Number(item.remainingQuantitySmall) > 0 ? "available" : "empty"}`}
                            >
                              {Number(item.remainingQuantitySmall) > 0 ? "متاحة" : "فارغة"}
                            </span>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan="8">لا توجد دفعات — تُنشأ آلياً عند اعتماد فواتير الشراء.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Manual Stock Deduction (INV-U21) */}
            <WithdrawForm
              materialId={material.id}
              materialName={material.name}
              largeUnitName={unitNameOf(material.largeUnitId)}
              batches={batches}
              conversionFactor={material.conversionFactor}
              canWithdraw={canWithdraw}
            />

            {/* Stock Movement Ledger (WithdrawnMaterialsTable) */}
            <section className="mat-general-card">
              <div className="mat-card-header">
                <div className="mat-card-title">
                  <Boxes size={16} />
                  <span>سجل الحركات التاريخية للمادة</span>
                </div>
              </div>
              <WithdrawnMaterialsTable
                materialId={material.id}
                conversionFactor={material.conversionFactor}
              />
            </section>
          </section>
        </div>
      </div>
    </div>
  );
}
