import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PackageCheck, PlusCircle, XCircle } from "lucide-react";
import Input from "@/shared/components/Input/Input";
import Select from "@/shared/components/Select/Select";
import Button from "@/shared/components/Button/Button";
import { getSupplierOptions } from "@/modules/admin/suppliers/services/suppliersService";
import { toSmallQuantityString } from "../adapters/inventory.adapter";
import { useUnitsQuery } from "../hooks/inventory.queries";
import { useCreateMaterial } from "../hooks/inventory.mutations";
import { firstInventoryFormError, materialFormSchema } from "../schemas/inventory.schema";
import "./AddMaterialForm.css";

const emptyForm = { name: "", supplierId: "", largeUnitId: "", smallUnitId: "", conversionFactor: "", smallQuantityStep: "1", referenceLargeUnitPrice: "", minStockLarge: "", expiryAlertDays: "" };
export default function AddMaterialForm() {
  const [form, setForm] = useState(emptyForm); const [validationError, setValidationError] = useState("");
  const mutation = useCreateMaterial({ onSuccess: () => { setForm(emptyForm); setValidationError(""); } });
  const suppliersQuery = useQuery({ queryKey: ["suppliers", "options"], queryFn: getSupplierOptions, staleTime: 5 * 60 * 1000 });
  const unitsQuery = useUnitsQuery();
  const supplierOptions = (suppliersQuery.data?.data || []).map((item) => ({ value: String(item.id), label: item.name }));
  const units = unitsQuery.data || [];
  const unitOptions = units.map(({ value, label }) => ({ value, label }));
  const largeUnitOptions = units
    .filter((unit) => unit.kind === "CONTAINER" || (["MASS", "VOLUME"].includes(unit.kind) && Number(unit.physicalFactor) > 1))
    .map(({ value, label }) => ({ value, label }));
  const selectedLargeUnit = units.find((unit) => String(unit.value) === String(form.largeUnitId));
  const expectedSmallKind = selectedLargeUnit?.kind === "CONTAINER" ? "COUNT" : selectedLargeUnit?.kind;
  const expectedSmallUnit = selectedLargeUnit
    ? units.find((unit) => unit.kind === expectedSmallKind && Number(unit.physicalFactor) === 1)
    : null;
  const smallUnitOptions = selectedLargeUnit
    ? (expectedSmallUnit ? [{ value: expectedSmallUnit.value, label: expectedSmallUnit.label }] : [])
    : unitOptions;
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
        const largeFactor = Number(large?.physicalFactor);
        const smallFactor = Number(small?.physicalFactor);
        next.conversionFactor = largeFactor > 0 && smallFactor > 0 ? String(largeFactor / smallFactor) : "";
      } else if (name === "smallUnitId") {
        const large = units.find((unit) => String(unit.value) === String(next.largeUnitId));
        const small = units.find((unit) => String(unit.value) === String(next.smallUnitId));
        const largeFactor = Number(large?.physicalFactor);
        const smallFactor = Number(small?.physicalFactor);
        if (largeFactor > 0 && smallFactor > 0) next.conversionFactor = String(largeFactor / smallFactor);
      }
      return next;
    });
  };
  const submit = (event) => {
    event.preventDefault();
    // The threshold is entered in the large unit; the server stores the small one.
    const minStockSmall = toSmallQuantityString(form.minStockLarge, form.conversionFactor);
    if (minStockSmall == null) { setValidationError("راجع حد التنبيه ومعامل التحويل"); return; }
    if (Number(form.minStockLarge) > 0 && Number(minStockSmall) === 0) { setValidationError("حد التنبيه صغير جدًا مقارنة بالوحدة المختارة"); return; }
    const largeUnit = units.find((unit) => String(unit.value) === String(form.largeUnitId));
    const smallUnit = units.find((unit) => String(unit.value) === String(form.smallUnitId));
    const parsed = materialFormSchema.safeParse({
      ...form,
      largeUnitKind: largeUnit?.kind || "",
      smallUnitKind: smallUnit?.kind || "",
      smallUnitPhysicalFactor: smallUnit?.physicalFactor == null ? "" : String(smallUnit.physicalFactor),
      minStockSmall,
      referenceLargeUnitPrice: form.referenceLargeUnitPrice || undefined,
      expiryAlertDays: form.expiryAlertDays === "" ? undefined : Number(form.expiryAlertDays),
    });
    if (!parsed.success) { setValidationError(firstInventoryFormError(parsed)); return; }
    mutation.mutate(parsed.data);
  };
  return <form className="material-form" onSubmit={submit}><div className="form-card-title"><PlusCircle size={20} className="title-icon" /><span>إضافة مادة خام</span></div>
    <div className="form-row form-row--4">
      <Input label="اسم المادة" name="name" value={form.name} onChange={change} required />
      <Select label="المورد" name="supplierId" value={form.supplierId} onChange={change} options={supplierOptions} placeholder={suppliersQuery.isLoading ? "جاري تحميل الموردين" : "اختر المورد"} required />
      <Select label="الوحدة الكبيرة" name="largeUnitId" value={form.largeUnitId} onChange={change} options={largeUnitOptions} placeholder="اختر الوحدة" required />
      <Select label="الوحدة الصغيرة" name="smallUnitId" value={form.smallUnitId} onChange={change} options={smallUnitOptions} placeholder="اختر الوحدة" required />
    </div>
    <div className="form-row form-row--4">
      <Input label="معامل التحويل (تلقائي)" name="conversionFactor" type="number" min="0.000001" step="any" value={form.conversionFactor} onChange={change} readOnly required />
      <Input label="خطوة الكمية الصغيرة" name="smallQuantityStep" type="number" min="0.000001" step="any" value={form.smallQuantityStep} onChange={change} required />
      <Input label="السعر المرجعي للكبيرة" name="referenceLargeUnitPrice" type="number" min="0" step="any" value={form.referenceLargeUnitPrice} onChange={change} />
      <Input label="حد التنبيه (كبيرة)" name="minStockLarge" type="number" min="0" step="any" value={form.minStockLarge} onChange={change} required />
    </div>
    <div className="form-row form-row--4"><Input label="التنبيه قبل الصلاحية (أيام)" name="expiryAlertDays" type="number" min="0" value={form.expiryAlertDays} onChange={change} /></div>
    {supplierOptions.length === 0 && !suppliersQuery.isLoading && <p className="form-api-error">لا يوجد موردون، أضف موردًا أولًا.</p>}
    {(validationError || mutation.isError) && <p className="form-api-error" role="alert">{validationError || mutation.error?.message || "تعذر حفظ المادة"}</p>}
    {mutation.isSuccess && <p className="form-api-success">تم حفظ المادة بنجاح.</p>}
    <div className="form-actions"><Button type="submit" icon={PackageCheck} loading={mutation.isPending} disabled={!supplierOptions.length}>حفظ المادة</Button><Button type="button" variant="secondary" icon={XCircle} onClick={() => { mutation.resetAttempt(); setForm(emptyForm); setValidationError(""); }}>إلغاء</Button></div></form>;
}
