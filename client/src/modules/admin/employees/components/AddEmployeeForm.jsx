import { useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, Save } from "lucide-react";
import Input from "@/shared/components/Input/Input";
import Select from "@/shared/components/Select/Select";
import Button from "@/shared/components/Button/Button";
import { useAuthStore } from "@/store/authStore";
import { can } from "@/modules/auth/permissions/permission";
import { useCreateEmployee } from "../hooks/employee.mutations";
import { toRoleOptions } from "../adapters/employee.adapter";
import { createEmployeeSchema, firstEmployeeFormError } from "../schemas/employee.schema";

const emptyForm = {
  name: "",
  passwordPlainText: "",
  position: "",
  phone: "",
  wage: "0",
  roleId: "",
  workStart: "08:00",
  workEnd: "16:00",
  graceMinutes: "0",
};

export default function AddEmployeeForm({ roles = [] }) {
  const permissions = useAuthStore((state) => state.permissions);
  const [form, setForm] = useState(emptyForm);
  const [showPassword, setShowPassword] = useState(false);
  const [validationError, setValidationError] = useState("");
  const mutation = useCreateEmployee({
    onSuccess: () => {
      setForm(emptyForm);
      setShowPassword(false);
      setValidationError("");
    },
  });
  const roleOptions = useMemo(
    () => toRoleOptions(Array.isArray(roles) ? roles : []).filter((role) => /^[0-9a-f]{24}$/i.test(role.value)),
    [roles]
  );

  // EMP-U16: Hierarchical optgroups separating Admin vs Operations roles
  const roleGroups = useMemo(() => {
    const adminRoles = [];
    const operationalRoles = [];
    for (const opt of roleOptions) {
      const lower = (opt.label || "").toLowerCase();
      if (lower.includes("admin") || lower.includes("مدير") || lower.includes("إدارة") || lower.includes("مشرف")) {
        adminRoles.push(opt);
      } else {
        operationalRoles.push(opt);
      }
    }
    const grps = [];
    if (adminRoles.length) grps.push({ label: "أدوار الإدارة والرقابة", options: adminRoles });
    if (operationalRoles.length) grps.push({ label: "أدوار التشغيل والخدمة", options: operationalRoles });
    return grps.length ? grps : null;
  }, [roleOptions]);

  useEffect(() => {
    if (!form.roleId && roleOptions.length) {
      setForm((current) => ({ ...current, roleId: roleOptions[0].value }));
    }
  }, [form.roleId, roleOptions]);

  if (!can(permissions, "employees.create")) return null;

  const set = (name, value) => {
    mutation.resetAttempt();
    setValidationError("");
    setForm((current) => ({ ...current, [name]: value }));
  };

  const submit = (event) => {
    event.preventDefault();
    const parsed = createEmployeeSchema.safeParse({
      name: form.name,
      passwordPlainText: form.passwordPlainText,
      position: form.position,
      phone: form.phone ? form.phone.trim() : null,
      wage: Number(form.wage || 0),
      roleId: form.roleId,
      workStart: form.workStart,
      workEnd: form.workEnd,
      timezone: "Africa/Cairo",
      graceMinutes: Number(form.graceMinutes),
    });
    if (!parsed.success) {
      setValidationError(firstEmployeeFormError(parsed));
      return;
    }
    mutation.mutate(parsed.data);
  };

  return (
    <section className="employee-form-card" aria-label="إضافة موظف">
      <div className="employee-card-title">
        <h2>إضافة موظف جديد</h2>
      </div>
      <form onSubmit={submit}>
        <div className="employee-fieldsets-row">
          {/* Component 1: Identity & Contact */}
          <fieldset className="employee-fieldset">
            <legend>الهوية وبيانات الاتصال</legend>
            <div className="employee-fieldset-inputs">
              <Input label="اسم الموظف" name="name" required value={form.name} onChange={(event) => set("name", event.target.value)} />
              <Input label="المسمى الوظيفي" name="position" required value={form.position} onChange={(event) => set("position", event.target.value)} />
              <Input label="رقم الهاتف (11 رقم)" name="phone" placeholder="مثال: 01012345678" value={form.phone} onChange={(event) => set("phone", event.target.value)} />
            </div>
          </fieldset>

          {/* Component 2: Security & Permissions */}
          <fieldset className="employee-fieldset">
            <legend>بيانات الدخول والصلاحيات</legend>
            <div className="employee-fieldset-inputs">
              <div style={{ position: "relative" }}>
                <Input
                  label="كلمة المرور"
                  name="passwordPlainText"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  value={form.passwordPlainText}
                  onChange={(event) => set("passwordPlainText", event.target.value)}
                />
                {/* EMP-U04: Eye / EyeOff Password visibility toggle */}
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="password-toggle-btn"
                  tabIndex={-1}
                  aria-label={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                  style={{
                    position: "absolute",
                    left: "8px",
                    top: "28px",
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                    color: "#6b7280",
                    padding: "4px"
                  }}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {/* EMP-U16: Hierarchical optgroup support */}
              <Select
                label="الدور الوظيفي"
                name="roleId"
                required
                value={form.roleId}
                onChange={(event) => set("roleId", event.target.value)}
                options={roleOptions}
                groups={roleGroups}
                placeholder={roleOptions.length ? "اختر الدور" : "لا توجد أدوار متاحة"}
              />
            </div>
          </fieldset>

          {/* Component 3: Financial & Shift Schedule */}
          <fieldset className="employee-fieldset">
            <legend>المالية ومواعيد الوردية</legend>
            <div className="employee-fieldset-inputs">
              <Input label="الأجر المالي (ج.م/ساعة)" name="wage" type="number" min="0" step="any" value={form.wage} onChange={(event) => set("wage", event.target.value)} />
              <Input label="بداية العمل (HH:MM)" name="workStart" type="time" required value={form.workStart} onChange={(event) => set("workStart", event.target.value)} />
              <Input label="نهاية العمل (HH:MM)" name="workEnd" type="time" required value={form.workEnd} onChange={(event) => set("workEnd", event.target.value)} />
              <Input
                label="مهلة التأخير (دقيقة)"
                name="graceMinutes"
                type="number"
                min="0"
                max="180"
                value={form.graceMinutes}
                onChange={(event) => set("graceMinutes", event.target.value)}
              />
            </div>
          </fieldset>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", marginTop: "10px" }}>
          <p className="employee-hint" style={{ margin: 0 }}>المنطقة الزمنية ثابتة: Africa/Cairo</p>
          <Button type="submit" loading={mutation.isPending} disabled={!roleOptions.length} icon={Save}>
            حفظ الموظف
          </Button>
        </div>
        {(validationError || mutation.isError) && (
          <p className="employee-alert error" role="alert" style={{ marginTop: "10px" }}>
            {validationError || mutation.error?.message || "تعذر حفظ الموظف"}
          </p>
        )}
        {mutation.isSuccess && <p className="employee-alert success" style={{ marginTop: "10px" }}>تم حفظ الموظف بنجاح</p>}
        {!roleOptions.length && <p className="employee-alert error" role="alert" style={{ marginTop: "10px" }}>يجب إنشاء دور واحد على الأقل قبل إضافة موظف.</p>}
      </form>
    </section>
  );
}
