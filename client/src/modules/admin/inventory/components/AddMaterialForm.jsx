import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PackageCheck, PlusCircle, XCircle } from "lucide-react";
import Input from "@/shared/components/Input/Input";
import Select from "@/shared/components/Select/Select";
import SearchSelect from "@/shared/components/SearchSelect/SearchSelect";
import Button from "@/shared/components/Button/Button";
import { getSupplierOptions } from "@/modules/admin/suppliers/services/suppliersService";
import { useDirtyFormGuard } from "@/shared/hooks/useDirtyFormGuard";
import { toSmallQuantityString } from "../adapters/inventory.adapter";
import { useUnitsQuery } from "../hooks/inventory.queries";
import { useCreateMaterial } from "../hooks/inventory.mutations";
import { firstInventoryFormError, materialFormSchema } from "../schemas/inventory.schema";
import "./AddMaterialForm.css";

const emptyForm = {
  name: "",
  sku: "",
  barcode: "",
  category: "BEVERAGE_INGREDIENT",
  supplierId: "",
  largeUnitId: "",
  smallUnitId: "",
  conversionFactor: "",
  smallQuantityStep: "1",
  referenceLargeUnitPrice: "",
  minStockLarge: "",
  expiryAlertDays: ""
};

export default function AddMaterialForm({ onSaved, onCancel }) {
  const [form, setForm] = useState(emptyForm);
  const [fieldErrors, setFieldErrors] = useState({});
  const [validationError, setValidationError] = useState("");
  const [supplierSearch, setSupplierSearch] = useState("");

  const isFormDirty = Object.keys(emptyForm).some((k) => form[k] !== emptyForm[k]);
  useDirtyFormGuard(isFormDirty, "لديك بيانات غير محفوظة في نموذج إضافة المادة الخام، هل تريد المغادرة؟");

  const mutation = useCreateMaterial({
    onSuccess: () => {
      setForm(emptyForm);
      setSupplierSearch("");
      setFieldErrors({});
      setValidationError("");
      if (typeof onSaved === "function") onSaved();
    }
  });

  const suppliersQuery = useQuery({
    queryKey: ["suppliers", "options"],
    queryFn: () => getSupplierOptions(),
    staleTime: 5 * 60 * 1000
  });

  const unitsQuery = useUnitsQuery();
  const supplierOptions = (suppliersQuery.data?.data || []).map((item) => ({
    value: String(item.id),
    label: item.name
  }));
  const filteredSupplierOptions = supplierSearch.trim()
    ? supplierOptions.filter((opt) =>
        opt.label.toLowerCase().includes(supplierSearch.trim().toLowerCase())
      )
    : supplierOptions;

  const units = unitsQuery.data || [];
  const unitOptions = units.map(({ value, label }) => ({ value, label }));
  const largeUnitOptions = units
    .filter((unit) => unit.kind === "CONTAINER" || (["MASS", "VOLUME"].includes(unit.kind) && Number(unit.physicalFactor) > 1))
    .map(({ value, label }) => ({ value, label }));

  const selectedLargeUnit = units.find((unit) => String(unit.value) === String(form.largeUnitId));
  const isContainer = selectedLargeUnit?.kind === "CONTAINER";
  const expectedSmallKind = isContainer ? "COUNT" : selectedLargeUnit?.kind;
  const expectedSmallUnit = selectedLargeUnit
    ? units.find((unit) => unit.kind === expectedSmallKind && Number(unit.physicalFactor) === 1)
    : null;

  const smallUnitOptions = selectedLargeUnit
    ? (expectedSmallUnit ? [{ value: expectedSmallUnit.value, label: expectedSmallUnit.label }] : [])
    : unitOptions;

  const validateField = (name, value) => {
    const nextErrors = { ...fieldErrors };
    if (name === "name") {
      if (!value || value.trim().length < 2) {
        nextErrors.name = "اسم المادة لا يقل عن حرفين";
      } else {
        delete nextErrors.name;
      }
    } else if (name === "minStockLarge") {
      if (value === "" || Number(value) < 0) {
        nextErrors.minStockLarge = "أدخل حد تنبيه صحيح وغير سالب";
      } else {
        delete nextErrors.minStockLarge;
      }
    } else if (name === "conversionFactor" && isContainer) {
      if (!value || Number(value) < 1) {
        nextErrors.conversionFactor = "عدد القطع في الكرتونة يجب ألا يقل عن 1";
      } else {
        delete nextErrors.conversionFactor;
      }
    }
    setFieldErrors(nextErrors);
  };

  const change = (event) => {
    mutation.resetAttempt();
    setValidationError("");
    const { name, value } = event.target;

    setForm((current) => {
      const next = { ...current, [name]: value };
      if (name === "largeUnitId") {
        const large = units.find((unit) => String(unit.value) === String(value));
        const expectedKind = large?.kind === "CONTAINER" ? "COUNT" : large?.kind;
        const small = large
          ? units.find((unit) => unit.kind === expectedKind && Number(unit.physicalFactor) === 1)
          : null;
        next.smallUnitId = small ? String(small.value) : "";
        if (large?.kind === "CONTAINER") {
          // Dynamic piece count, default to empty or user-input
          next.conversionFactor = current.conversionFactor || "12";
        } else {
          const largeFactor = Number(large?.physicalFactor);
          const smallFactor = Number(small?.physicalFactor);
          next.conversionFactor = largeFactor > 0 && smallFactor > 0 ? String(largeFactor / smallFactor) : "";
        }
      } else if (name === "smallUnitId" && !isContainer) {
        const large = units.find((unit) => String(unit.value) === String(next.largeUnitId));
        const small = units.find((unit) => String(unit.value) === String(next.smallUnitId));
        const largeFactor = Number(large?.physicalFactor);
        const smallFactor = Number(small?.physicalFactor);
        if (largeFactor > 0 && smallFactor > 0) next.conversionFactor = String(largeFactor / smallFactor);
      }
      return next;
    });

    validateField(name, value);
  };

  const submit = (event) => {
    event.preventDefault();
    const minStockSmall = toSmallQuantityString(form.minStockLarge, form.conversionFactor);
    if (minStockSmall == null) {
      setValidationError("راجع حد التنبيه ومعامل التحويل");
      return;
    }
    if (Number(form.minStockLarge) > 0 && Number(minStockSmall) === 0) {
      setValidationError("حد التنبيه صغير جدًا مقارنة بالوحدة المختارة");
      return;
    }
    const largeUnit = units.find((unit) => String(unit.value) === String(form.largeUnitId));
    const smallUnit = units.find((unit) => String(unit.value) === String(form.smallUnitId));
    const { minStockLarge: _minStockLarge, ...restForm } = form;
    const parsed = materialFormSchema.safeParse({
      ...restForm,
      sku: restForm.sku.trim() || undefined,
      barcode: restForm.barcode.trim() || undefined,
      supplierId: restForm.supplierId ? String(restForm.supplierId) : undefined,
      largeUnitKind: largeUnit?.kind || "",
      smallUnitKind: smallUnit?.kind || "",
      smallUnitPhysicalFactor: smallUnit?.physicalFactor == null ? "" : String(smallUnit.physicalFactor),
      minStockSmall,
      referenceLargeUnitPrice: restForm.referenceLargeUnitPrice.trim() || undefined,
      expiryAlertDays: restForm.expiryAlertDays === "" ? 30 : Number(restForm.expiryAlertDays)
    });
    if (!parsed.success) {
      setValidationError(firstInventoryFormError(parsed));
      return;
    }
    mutation.mutate(parsed.data);
  };

  return (
    <form className="material-form" onSubmit={submit} style={{ borderRadius: 0 }}>
      <div className="form-card-title">
        <PlusCircle size={20} className="title-icon" />
        <span>إضافة مادة خام جديدة</span>
      </div>

      <div className="form-row form-row--4">
        <div>
          <Input
            label="اسم المادة"
            name="name"
            value={form.name}
            onChange={change}
            onBlur={(e) => validateField("name", e.target.value)}
            required
            style={{ borderRadius: 0, borderColor: fieldErrors.name ? "#ef4444" : undefined }}
          />
          {fieldErrors.name && <span className="field-error-msg">{fieldErrors.name}</span>}
        </div>
        <div style={{ borderRadius: 0 }}>
          <SearchSelect
            id="add-material-supplier-select"
            label="المورد *"
            value={form.supplierId}
            search={supplierSearch}
            onSearch={(text) => {
              setSupplierSearch(text);
              if (!text.trim() && form.supplierId) {
                change({ target: { name: "supplierId", value: "" } });
              }
            }}
            onSelect={(option) => {
              const selectedVal = typeof option === "object" ? option?.value ?? "" : String(option ?? "");
              const selectedLabel = typeof option === "object" ? option?.label ?? "" : "";
              setSupplierSearch(selectedLabel);
              change({ target: { name: "supplierId", value: selectedVal } });
            }}
            options={filteredSupplierOptions.map((opt) => ({
              value: opt.value,
              label: opt.label,
              description: `كود المورد: ${opt.value.slice(-6)}`
            }))}
            loading={suppliersQuery.isLoading}
            error={fieldErrors.supplierId}
            placeholder={suppliersQuery.isLoading ? "جاري تحميل الموردين" : "ابحث عن المورد واختر"}
          />
        </div>
        <Select
          label="الوحدة الكبيرة"
          name="largeUnitId"
          value={form.largeUnitId}
          onChange={change}
          options={largeUnitOptions}
          placeholder="اختر الوحدة"
          required
        />
        <Select
          label="الوحدة الصغيرة"
          name="smallUnitId"
          value={form.smallUnitId}
          onChange={change}
          options={smallUnitOptions}
          placeholder="اختر الوحدة"
          required
        />
      </div>

      <div className="form-row form-row--4">
        <div>
          <Input
            label={isContainer ? "عدد القطع في الكرتونة" : "معامل التحويل (تلقائي)"}
            name="conversionFactor"
            type="number"
            min="1"
            step="any"
            value={form.conversionFactor}
            onChange={change}
            onBlur={(e) => validateField("conversionFactor", e.target.value)}
            readOnly={!isContainer}
            required
            style={{
              borderRadius: 0,
              background: isContainer ? "#ffffff" : "#f8fafc",
              borderColor: fieldErrors.conversionFactor ? "#ef4444" : undefined
            }}
          />
          {fieldErrors.conversionFactor && <span className="field-error-msg">{fieldErrors.conversionFactor}</span>}
        </div>
        <Input
          label="خطوة الكمية الصغيرة"
          name="smallQuantityStep"
          type="number"
          min="0.000001"
          step="any"
          value={form.smallQuantityStep}
          onChange={change}
          required
          style={{ borderRadius: 0 }}
        />
        <Input
          label="السعر المرجعي للكبيرة"
          name="referenceLargeUnitPrice"
          type="number"
          min="0"
          step="any"
          value={form.referenceLargeUnitPrice}
          onChange={change}
          style={{ borderRadius: 0 }}
        />
        <div>
          <Input
            label="حد التنبيه (كبيرة)"
            name="minStockLarge"
            type="number"
            min="0"
            step="any"
            value={form.minStockLarge}
            onChange={change}
            onBlur={(e) => validateField("minStockLarge", e.target.value)}
            required
            style={{ borderRadius: 0, borderColor: fieldErrors.minStockLarge ? "#ef4444" : undefined }}
          />
          {fieldErrors.minStockLarge && <span className="field-error-msg">{fieldErrors.minStockLarge}</span>}
        </div>
      </div>

      <div className="form-row form-row--4">
        <Input
          label="التنبيه قبل الصلاحية (أيام)"
          name="expiryAlertDays"
          type="number"
          min="0"
          value={form.expiryAlertDays}
          onChange={change}
          style={{ borderRadius: 0 }}
        />
        <Input
          label="كود الصنف (SKU)"
          name="sku"
          placeholder="اختياري (مثال: BEV-COF-01)"
          value={form.sku}
          onChange={change}
          style={{ borderRadius: 0 }}
        />
        <Input
          label="الباركود الدولي"
          name="barcode"
          placeholder="اختياري (مسح أو إدخال يدوي)"
          value={form.barcode}
          onChange={change}
          style={{ borderRadius: 0 }}
        />
        <Select
          label="تصنيف الصنف"
          name="category"
          value={form.category}
          onChange={change}
          options={[
            { value: "BEVERAGE_INGREDIENT", label: "خامات مشروبات" },
            { value: "PACKAGING_DISPOSABLE", label: "مواد تعبئة وتغليف" },
            { value: "OPERATIONAL_SUPPLY", label: "مهمات تشغيل" },
            { value: "OTHER", label: "أخرى" }
          ]}
        />
      </div>

      {supplierOptions.length === 0 && !suppliersQuery.isLoading && (
        <p className="form-api-error">لا يوجد موردون، أضف موردًا أولًا.</p>
      )}
      {(validationError || mutation.isError) && (
        <p className="form-api-error" role="alert">
          {validationError || mutation.error?.message || "تعذر حفظ المادة"}
        </p>
      )}
      {mutation.isSuccess && <p className="form-api-success">تم حفظ المادة بنجاح.</p>}

      <div className="form-actions">
        <Button
          type="submit"
          icon={PackageCheck}
          loading={mutation.isPending}
          disabled={!supplierOptions.length}
          style={{ borderRadius: 0 }}
        >
          حفظ المادة
        </Button>
        <Button
          type="button"
          variant="secondary"
          icon={XCircle}
          onClick={() => {
            mutation.resetAttempt();
            setForm(emptyForm);
            setFieldErrors({});
            setValidationError("");
            if (typeof onCancel === "function") onCancel();
          }}
          style={{ borderRadius: 0 }}
        >
          إلغاء
        </Button>
      </div>
    </form>
  );
}
