import { Fragment, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowRight, Check, Copy, Eye, EyeOff, KeyRound, Laptop, Pencil, Save, ShieldCheck, Trash2, Unlock } from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import Button from "@/shared/components/Button/Button";
import Input from "@/shared/components/Input/Input";
import Select from "@/shared/components/Select/Select";
import { AsyncState, ConfirmAction, ConflictDialog, ServerPagination } from "@/shared/components";
import { isConflict } from "@/api/apiError";
import { useAuthStore } from "@/store/authStore";
import { can } from "@/modules/auth/permissions/permission";
import { adminNavigation } from "@/modules/auth/permissions/adminNavigation";
import { isAdminRole } from "@/modules/auth/permissions/role";
import { useEmployeeDetails, useEmployeeDevices, usePermissionsCatalog, useRoles } from "../hooks/employee.queries";
import { useApproveDevice, useBlockDevice, useRevokeDevice, useReplacePermissionMatrix, useUpdateEmployee, useDeleteEmployee, useUnlockEmployee } from "../hooks/employee.mutations";
import { useOptimisticAction } from "../hooks/useOptimisticAction";
import { toRoleOptions } from "../adapters/employee.adapter";
import AuditDiffViewer from "../components/AuditDiffViewer";
import {
  deviceDecisionSchema,
  firstEmployeeFormError,
  permissionMatrixSchema,
  updateEmployeeSchema,
} from "../schemas/employee.schema";
import "./EmployeeDetailsPage.css";

const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("ar-EG");
};

const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("ar-EG");
};

const formatTime = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
};

const asItems = (value) => {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.items)) return value.items;
  return [];
};

function EmployeeDeviceRow({ device, canDecide, isRootAdmin }) {
  const [formError, setFormError] = useState("");
  const [copiedFP, setCopiedFP] = useState(false);
  const approve = useApproveDevice();
  const block = useBlockDevice();
  const revoke = useRevokeDevice();
  const pending = approve.isPending || block.isPending || revoke.isPending;
  // EMP-C10: Encapsulated OCC conflict handling hook
  const { ConflictDialogElement, resetConflict, hasConflict } = useOptimisticAction([approve, block, revoke]);
  const reset = resetConflict;

  const basePayload = () => {
    const parsed = deviceDecisionSchema.safeParse({
      expectedVersion: Number(device.version ?? 0),
    });
    if (!parsed.success) {
      setFormError(firstEmployeeFormError(parsed));
      return null;
    }
    setFormError("");
    return parsed.data;
  };

  const copyFingerprint = () => {
    if (!device.fingerprintHash) return;
    navigator.clipboard?.writeText(device.fingerprintHash);
    setCopiedFP(true);
    setTimeout(() => setCopiedFP(false), 2000);
  };

  const runApprove = () => {
    const body = basePayload();
    if (!body) return;
    reset();
    approve.mutate({ deviceId: String(device.id), ...body });
  };
  const runBlock = () => {
    const body = basePayload();
    if (!body) return;
    reset();
    return block.mutateAsync({ deviceId: String(device.id), ...body, reason: "قرار إداري" });
  };
  const runRevoke = () => {
    const body = basePayload();
    if (!body) return;
    reset();
    return revoke.mutateAsync({ deviceId: String(device.id), ...body, reason: "قرار إداري" });
  };

  return (
    <tr>
      <td>{device.name || "جهاز غير مسمى"}</td>
      <td>
        {/* EMP-U08: Monospace fingerprint chip with copy action */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
          <code
            style={{
              background: "#f4ece4",
              padding: "2px 6px",
              fontSize: "11px",
              fontFamily: "monospace",
              borderRadius: "0px"
            }}
            title={device.fingerprintHash || "—"}
          >
            {device.fingerprintHash ? `FP: ${device.fingerprintHash.slice(0, 10)}...` : "—"}
          </code>
          {device.fingerprintHash && (
            <button
              type="button"
              onClick={copyFingerprint}
              style={{
                background: "transparent",
                border: "none",
                cursor: "pointer",
                padding: "2px",
                color: copiedFP ? "#15803d" : "#785c4a"
              }}
              title="نسخ بصمة الجهاز"
            >
              {copiedFP ? <Check size={12} /> : <Copy size={12} />}
            </button>
          )}
        </div>
      </td>
      <td>{device.browser || "—"}</td>
      <td>{device.os || "—"}</td>
      <td>{device.attemptCount ?? "—"}</td>
      <td>
        <span className={`device-status device-status--${String(device.status || "PENDING").toLowerCase()}`}>
          {device.statusLabel || device.status}
        </span>
      </td>
      <td>{formatDateTime(device.lastSeenAt || device.lastLoginAt || device.firstSeenAt)}</td>
      <td>
        {isRootAdmin ? (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "2px 6px",
              fontSize: "11px",
              fontWeight: "bold",
              borderRadius: "0px",
              background: "#fff3cd",
              color: "#856404",
              border: "1px solid #ffeeba"
            }}
            title="جهاز مسؤول النظام الأساسي معتمد ومحمي من الحظر"
          >
            محمي
          </span>
        ) : canDecide ? (
          <div className="device-actions device-actions--compact">
            {String(device.status) !== "APPROVED" ? (
              <button type="button" className="device-decision" disabled={pending} onClick={runApprove}>
                اعتماد الجهاز
              </button>
            ) : (
              /* EMP-U08: Mandatory confirmation dialog for revoking device */
              <ConfirmAction
                triggerClassName="device-decision"
                title="إلغاء اعتماد الجهاز"
                message={`هل أنت متأكد من إلغاء اعتماد هذا الجهاز (${device.name || "جهاز غير مسمى"})؟ سيتطلب الدخول مجدداً موافقة الإدارة.`}
                confirmLabel="إلغاء الاعتماد"
                pending={revoke.isPending}
                onConfirm={runRevoke}
              >
                إلغاء الاعتماد
              </ConfirmAction>
            )}
            {String(device.status) !== "BLOCKED" && (
              /* EMP-U08: Mandatory confirmation dialog for blocking device */
              <ConfirmAction
                danger
                triggerClassName="device-decision device-decision--danger"
                title="حظر الجهاز نهائياً"
                message={`هل أنت متأكد من حظر هذا الجهاز (${device.name || "جهاز غير مسمى"})؟ سيتم منع الجهاز من الوصول فورياً.`}
                confirmLabel="حظر الجهاز"
                pending={block.isPending}
                onConfirm={runBlock}
              >
                حظر الجهاز
              </ConfirmAction>
            )}
          </div>
        ) : (
          <span>—</span>
        )}
        {(formError || approve.isError || block.error || revoke.isError) && !hasConflict && (
          <small className="row-error" role="alert">
            {formError || approve.error?.message || block.error?.message || revoke.error?.message}
          </small>
        )}
        {ConflictDialogElement}
      </td>
    </tr>
  );
}

function BasicInfoSection({ employee, roles, canUpdate, onSaved }) {
  const [form, setForm] = useState({
    name: "",
    position: "",
    phone: "",
    wage: "0",
    roleId: "",
    passwordPlainText: "",
    workStart: "08:00",
    workEnd: "16:00",
    graceMinutes: "0"
  });
  const [formError, setFormError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const mutation = useUpdateEmployee(String(employee.id), { onSuccess: () => { setForm((current) => ({ ...current, passwordPlainText: "" })); setFormError(""); onSaved?.(); } });
  // EMP-C10: Centralized OCC hook
  const { ConflictDialogElement, hasConflict: conflicted } = useOptimisticAction(mutation, { onReload: onSaved });

  const roleOptions = useMemo(() => toRoleOptions(roles), [roles]);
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
    setForm({
      name: employee.name || "",
      position: employee.position || "",
      phone: employee.phone || "",
      wage: String(employee.wage ?? 0),
      roleId: employee.roleId ? String(employee.roleId) : "",
      passwordPlainText: "",
      workStart: employee.schedule?.workStart || "08:00",
      workEnd: employee.schedule?.workEnd || "16:00",
      graceMinutes: String(employee.schedule?.graceMinutes ?? 0),
    });
  }, [employee]);

  if (!canUpdate) {
    return (
      <section className="employee-detail-card" aria-label="البيانات الأساسية">
        <h2>البيانات الأساسية</h2>
        <dl className="employee-readonly">
          <div><dt>الاسم</dt><dd>{employee.name || "—"}</dd></div>
          <div><dt>المنصب</dt><dd>{employee.position || "—"}</dd></div>
          <div><dt>الهاتف</dt><dd>{employee.phone || "—"}</dd></div>
          <div><dt>الأجر المالي</dt><dd>{employee.wage ? `${employee.wage} ج.م` : "—"}</dd></div>
          <div><dt>الحالة</dt><dd>{employee.statusLabel || employee.status}</dd></div>
          <div><dt>الوردية</dt><dd>{employee.schedule ? `${employee.schedule.workStart || "—"} – ${employee.schedule.workEnd || "—"}` : "—"}</dd></div>
        </dl>
      </section>
    );
  }

  const set = (name, value) => {
    mutation.resetAttempt();
    setFormError("");
    setForm((current) => ({ ...current, [name]: value }));
  };

  const save = () => {
    const parsed = updateEmployeeSchema.safeParse({
      name: form.name,
      position: form.position,
      phone: form.phone ? form.phone.trim() : null,
      wage: Number(form.wage || 0),
      roleId: form.roleId || undefined,
      ...(form.passwordPlainText ? { passwordPlainText: form.passwordPlainText } : {}),
      schedule: {
        workStart: form.workStart,
        workEnd: form.workEnd,
        timezone: "Africa/Cairo",
        graceMinutes: Number(form.graceMinutes),
      },
      expectedVersion: Number(employee.version ?? 0),
    });
    if (!parsed.success) {
      setFormError(firstEmployeeFormError(parsed));
      return Promise.reject(new Error(firstEmployeeFormError(parsed)));
    }
    setFormError("");
    return mutation.mutateAsync(parsed.data);
  };

  return (
    <section className="employee-detail-card" aria-label="البيانات الأساسية">
      <h2>البيانات الأساسية</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save().catch(() => {});
        }}
      >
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
                  label="كلمة مرور جديدة"
                  name="passwordPlainText"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="اتركها فارغة بدون تغيير"
                  value={form.passwordPlainText}
                  onChange={(event) => set("passwordPlainText", event.target.value)}
                />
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
              <Select
                label="الدور الوظيفي"
                name="roleId"
                value={form.roleId}
                onChange={(event) => set("roleId", event.target.value)}
                options={roleOptions}
                groups={roleGroups}
                placeholder="بدون تغيير"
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

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", marginTop: "14px" }}>
          <p className="employee-hint" style={{ margin: 0 }}>المنطقة الزمنية ثابتة: Africa/Cairo</p>
          <Button type="submit" loading={mutation.isPending} icon={Save}>
            حفظ البيانات
          </Button>
        </div>
        {(formError || mutation.isError) && !conflicted && (
          <p className="employee-alert error" role="alert" style={{ marginTop: "10px" }}>
            {formError || mutation.error?.message}
          </p>
        )}
        {mutation.isSuccess && <p className="employee-alert success" style={{ marginTop: "10px" }}>تم حفظ بيانات الموظف بنجاح</p>}
      </form>
      {ConflictDialogElement}
    </section>
  );
}

function PermissionMatrixSection({ employeeId, employee, roles, canManage, onSaved }) {
  const permissions = useAuthStore((state) => state.permissions);
  const catalog = usePermissionsCatalog();
  const [roleId, setRoleId] = useState("");
  const [allowed, setAllowed] = useState([]);
  const [pagesVisible, setPagesVisible] = useState({});
  const [formError, setFormError] = useState("");
  const mutation = useReplacePermissionMatrix(String(employeeId), { onSuccess: () => { setFormError(""); onSaved?.(); } });
  // EMP-C10: Centralized OCC hook
  const { ConflictDialogElement, hasConflict } = useOptimisticAction(mutation, { onReload: onSaved });
  void permissions;

  const stored = employee?.matrix ?? employee?.permissionsMatrix ?? null;
  const fallbackRoleId = employee?.roleId ? String(employee.roleId) : "";

  useEffect(() => {
    const matrix = stored || {};
    const initialRole = matrix.roleId ? String(matrix.roleId) : fallbackRoleId;
    const rawRows = Array.isArray(matrix.permissions) ? matrix.permissions : Array.isArray(matrix.rows) ? matrix.rows : [];
    const initialAllowed = rawRows
      .filter((entry) => (typeof entry === "string" ? true : entry?.effect === "ALLOW"))
      .map((entry) => (typeof entry === "string" ? entry : String(entry.permissionKey ?? entry.key)));
    const rawPages = Array.isArray(matrix.pages) ? matrix.pages : [];
    const initialPages = {};
    for (const page of rawPages) {
      if (page?.pageKey) initialPages[String(page.pageKey)] = page.visible !== false;
    }
    setRoleId(initialRole);
    setAllowed(initialAllowed.filter((key) => !key.startsWith("employees.")));
    setPagesVisible(initialPages);
  }, [stored, fallbackRoleId]);

  const sidebarPages = useMemo(() => {
    const seen = new Map();
    for (const entry of adminNavigation) {
      if (entry?.adminOnly) continue;
      if (entry?.pageKey && !seen.has(entry.pageKey)) seen.set(entry.pageKey, entry.pageName || entry.pageKey);
    }
    return [...seen.entries()].map(([pageKey, pageName]) => ({ pageKey, pageName }));
  }, []);
  const pageRows = useMemo(() => {
    const rows = [];
    for (let index = 0; index < sidebarPages.length; index += 2) {
      rows.push(sidebarPages.slice(index, index + 2));
    }
    return rows;
  }, [sidebarPages]);
  const keyToPage = useMemo(() => {
    const map = new Map();
    for (const permission of catalog.data?.permissions || []) {
      if (permission?.key) map.set(String(permission.key), String(permission.pageKey || ""));
    }
    return map;
  }, [catalog.data]);
  const keysByPage = useMemo(() => {
    const map = new Map();
    for (const [key, pageKey] of keyToPage) {
      if (!map.has(pageKey)) map.set(pageKey, []);
      map.get(pageKey).push(key);
    }
    return map;
  }, [keyToPage]);

  if (!canManage) return null;

  const togglePage = (pageKey) => {
    mutation.resetAttempt();
    setFormError("");
    setPagesVisible((current) => ({ ...current, [pageKey]: (current[pageKey] ?? true) === false }));
  };

  // EMP-U19: Batch toggles for fast configuration on tablets
  const enableAllPages = () => {
    mutation.resetAttempt();
    setFormError("");
    const next = {};
    for (const { pageKey } of sidebarPages) next[pageKey] = true;
    setPagesVisible(next);
  };

  const disableAllPages = () => {
    mutation.resetAttempt();
    setFormError("");
    const next = {};
    for (const { pageKey } of sidebarPages) next[pageKey] = false;
    setPagesVisible(next);
  };

  const submit = (event) => {
    event.preventDefault();
    if (catalog.isLoading) {
      setFormError("انتظر تحميل كتالوج الصلاحيات ثم احفظ مجددًا");
      return;
    }
    const sidebarKeySet = new Set(sidebarPages.map(({ pageKey }) => pageKey));
    let permissionKeys;
    if (catalog.isError || keysByPage.size === 0) {
      permissionKeys = [...new Set(allowed)];
    } else {
      const next = new Set();
      for (const { pageKey } of sidebarPages) {
        if (pagesVisible[pageKey] ?? true) {
          for (const key of keysByPage.get(pageKey) ?? []) next.add(key);
        }
      }
      for (const key of allowed) {
        if (!sidebarKeySet.has(keyToPage.get(key))) next.add(key);
      }
      permissionKeys = [...next];
    }
    const parsed = permissionMatrixSchema.safeParse({
      roleId,
      permissions: permissionKeys.map((permissionKey) => ({ permissionKey, effect: "ALLOW" })),
      pages: sidebarPages.map(({ pageKey }) => ({ pageKey, visible: pagesVisible[pageKey] ?? true })),
      expectedPermissionsVersion: Math.max(1, Number(employee?.permissionsVersion ?? 0)),
    });
    if (!parsed.success) {
      setFormError(firstEmployeeFormError(parsed));
      return;
    }
    setFormError("");
    mutation.mutate(parsed.data);
  };

  return (
    <section className="employee-detail-card" aria-label="مصفوفة الصلاحيات">
      <h2>
        <ShieldCheck size={17} />
        مصفوفة الصلاحيات
      </h2>
      {employee?.isRootAdmin && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", background: "rgba(66, 32, 6, 0.6)", border: "1px solid #ca8a04", color: "#fef08a", marginBottom: 12, borderRadius: "0px", fontSize: "13px" }}>
          <ShieldCheck size={16} color="#eab308" />
          <span>هذا الحساب يتمتع بحصانة مسؤول النظام الأساسي (Root Admin). كافة الصفحات والصلاحيات مفعلة تلقائياً ومحمية نظامياً.</span>
        </div>
      )}
      <form onSubmit={submit}>
        {catalog.isLoading && <p className="employee-empty">جاري تحميل كتالوج الصلاحيات...</p>}
        {catalog.isError && <p className="employee-alert error" role="alert">تعذر تحميل كتالوج الصلاحيات — سيتم الاحتفاظ بالصلاحيات الحالية عند الحفظ</p>}
        {/* EMP-U19: Batch actions for quick permission assignment */}
        <div className="matrix-batch-actions" style={{ display: "flex", gap: "10px", margin: "12px 0", flexWrap: "wrap" }}>
          <button
            type="button"
            className="matrix-batch-btn enable-all"
            style={{
              padding: "6px 14px",
              background: "#f0fdf4",
              border: "1px solid #bbf7d0",
              color: "#166534",
              fontSize: "12px",
              fontWeight: "600",
              borderRadius: "0px",
              cursor: employee?.isRootAdmin ? "not-allowed" : "pointer"
            }}
            onClick={enableAllPages}
            disabled={employee?.isRootAdmin}
          >
            تفعيل جميع الصفحات
          </button>
          <button
            type="button"
            className="matrix-batch-btn disable-all"
            style={{
              padding: "6px 14px",
              background: "#fef2f2",
              border: "1px solid #fecaca",
              color: "#991b1b",
              fontSize: "12px",
              fontWeight: "600",
              borderRadius: "0px",
              cursor: employee?.isRootAdmin ? "not-allowed" : "pointer"
            }}
            onClick={disableAllPages}
            disabled={employee?.isRootAdmin}
          >
            إلغاء جميع الصفحات
          </button>
        </div>

        {/* EMP-U19: Responsive Card Grid Layout */}
        <div className="erp-permission-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "10px", margin: "14px 0" }}>
          {sidebarPages.map(({ pageKey, pageName }) => {
            const visible = employee?.isRootAdmin ? true : (pagesVisible[pageKey] ?? true);
            return (
              <div
                key={pageKey}
                className="erp-permission-card"
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "10px 14px",
                  background: visible ? "#fff" : "#fbf9f6",
                  border: visible ? "1px solid #d4c5b9" : "1px solid #eee4da",
                  borderRadius: "0px",
                  transition: "all 0.15s ease"
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                  <span style={{ fontSize: "13px", fontWeight: "600", color: visible ? "#30251f" : "#8a7669" }}>
                    {pageName}
                  </span>
                  <code style={{ fontSize: "11px", color: "#8a7669", fontFamily: "monospace" }}>
                    /{pageKey}
                  </code>
                </div>
                <button
                  type="button"
                  disabled={employee?.isRootAdmin}
                  onClick={() => togglePage(pageKey)}
                  style={{
                    padding: "4px 12px",
                    fontSize: "11.5px",
                    fontWeight: "bold",
                    borderRadius: "0px",
                    cursor: employee?.isRootAdmin ? "not-allowed" : "pointer",
                    border: visible ? "1px solid #166534" : "1px solid #b91c1c",
                    background: visible ? "#f0fdf4" : "#fef2f2",
                    color: visible ? "#166534" : "#b91c1c"
                  }}
                  aria-label={`إظهار صفحة ${pageName}`}
                >
                  {visible ? "ظاهر" : "مخفي"}
                </button>
              </div>
            );
          })}
        </div>

        {(formError || mutation.isError) && !hasConflict && (
          <p className="employee-alert error" role="alert">
            {formError || mutation.error?.message}
          </p>
        )}
        {mutation.isSuccess && <p className="employee-alert success">تم حفظ مصفوفة الصلاحيات</p>}
        {!employee?.isRootAdmin && (
          <Button type="submit" loading={mutation.isPending} disabled={catalog.isLoading}>
            حفظ المصفوفة
          </Button>
        )}
      </form>
      {ConflictDialogElement}
    </section>
  );
}

export default function EmployeeDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const permissions = useAuthStore((state) => state.permissions);
  const canViewPassword = can(permissions, "employees.password.view");
  const canUpdate = can(permissions, "employees.update");
  const canDecide = can(permissions, "employees.devices.decide");
  const canManageMatrix = can(permissions, "employees.permissions.manage");

  const [activityPage, setActivityPage] = useState(1);
  const [devicePage, setDevicePage] = useState(1);
  const [attendancePage, setAttendancePage] = useState(1);
  const include = useMemo(
    () => (canViewPassword ? ["password", "attendance", "permissions", "activity"] : ["attendance", "permissions", "activity"]),
    [canViewPassword],
  );
  const details = useEmployeeDetails(id, include, { activityPage, activityLimit: 10, attendancePage, attendanceLimit: 10 });
  const devicesQuery = useEmployeeDevices({ employeeId: id, page: devicePage, limit: 10 });
  const rolesQuery = useRoles();
  const roles = rolesQuery.data?.roles || [];
  const deleteMutation = useDeleteEmployee();
  const unlockMutation = useUnlockEmployee();
  const currentEmployeeId = useAuthStore((state) => state.employee?.id);
  const [showPassword, setShowPassword] = useState(false);
  const [copiedPassword, setCopiedPassword] = useState(false);

  const refetchAll = async () => {
    await Promise.all([details.refetch(), devicesQuery.refetch()]);
  };

  if (details.isLoading) return <p className="employee-details-state">جاري تحميل الموظف...</p>;
  const employee = details.data?.employee;
  if (details.isError || !employee) {
    return (
      <div className="employee-details-page" dir="rtl">
        <PageHeader title="الموظف" breadcrumbs={["الموظفون", "التفاصيل"]} />
        <div className="employee-details-shell">
          <button type="button" className="employee-back" onClick={() => navigate("/admin/employees")}>
            <ArrowRight size={16} />
            رجوع
          </button>
          <AsyncState loading={false} error={details.error} onRetry={details.refetch} empty={!details.error} emptyText="الموظف غير موجود">
            <span />
          </AsyncState>
        </div>
      </div>
    );
  }

  const devices = Array.isArray(devicesQuery.data?.items) ? devicesQuery.data.items : [];
  const devicesPageMeta = devicesQuery.data?.pageMeta;
  const attendance = asItems(details.data?.attendance);
  const attendancePageMeta = details.data?.attendance?.pageMeta;
  const passwordPlainText = details.data?.passwordPlainText ?? null;
  const employeeRole = roles.find((role) => String(role.id) === String(employee?.roleId));
  const isAdminEmployee = isAdminRole(employeeRole);

  const isLockedOut = Boolean(
    employee.isLockedOut ||
    (employee.lockoutUntil && new Date(employee.lockoutUntil) > new Date())
  );

  const copyPassword = () => {
    if (!passwordPlainText) return;
    navigator.clipboard?.writeText(passwordPlainText);
    setCopiedPassword(true);
    setTimeout(() => setCopiedPassword(false), 2000);
  };

  return (
    <div className="employee-details-page" dir="rtl">
      <PageHeader title={`الموظف: ${employee.name || "—"}`} breadcrumbs={["الموظفون", employee.name || "التفاصيل"]} />
      <div className="employee-details-shell">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className="employee-back" onClick={() => navigate("/admin/employees")}>
            <ArrowRight size={16} />
            رجوع
          </button>
          {canUpdate && (
            <Button
              variant="secondary"
              onClick={() => document.querySelector('[aria-label="البيانات الأساسية"]')?.scrollIntoView({ behavior: "smooth", block: "start" })}
            >
              <Pencil size={16} />
              تعديل بيانات الموظف
            </Button>
          )}
          {/* EMP-U18: Administrative immediate account unlock button in details page */}
          {isLockedOut && canUpdate && (
            <ConfirmAction
              triggerClassName="employee-view"
              style={{
                background: "#fef3c7",
                borderColor: "#fde68a",
                color: "#92400e",
                borderRadius: "0px",
                padding: "6px 12px",
                fontSize: "12px",
                fontWeight: "bold"
              }}
              title="فك قفل الحساب"
              message={`هل ترغب في فك قفل حساب ${employee.name} وإعادة تصفير محاولات تسجيل الدخول الفاشلة فورياً؟`}
              confirmLabel="فك القفل الآن"
              pending={unlockMutation.isPending}
              onConfirm={() => unlockMutation.mutateAsync(String(employee.id)).then(() => refetchAll())}
            >
              <Unlock size={15} />
              فك قفل الحساب ({employee.lockoutRemainingMinutes || 15} د)
            </ConfirmAction>
          )}
          {canUpdate && String(currentEmployeeId ?? "") !== String(employee.id) && (
            (isAdminEmployee || employee.isRootAdmin) ? (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  padding: "6px 12px",
                  fontSize: "12px",
                  fontWeight: "bold",
                  borderRadius: "0px",
                  background: "#fff3cd",
                  color: "#856404",
                  border: "1px solid #ffeeba"
                }}
                title="مسؤول النظام الأساسي محمي ولا يمكن حذفه نهائياً"
              >
                <ShieldCheck size={15} />
                مسؤول النظام محمي
              </span>
            ) : (
              <ConfirmAction
                danger
                triggerClassName="employee-delete"
                title="أرشفة وحذف الموظف"
                message={`سيتم أرشفة حساب ${employee.name} وحفظ كافة القيود المحاسبية والتاريخية.`}
                confirmLabel="أرشفة وحذف"
                pending={deleteMutation.isPending}
                onConfirm={() => deleteMutation.mutateAsync({ employeeId: String(employee.id), expectedVersion: Number(employee.version ?? 0) }).then(() => navigate("/admin/employees"))}
              >
                <Trash2 size={16} />
                أرشفة وحذف
              </ConfirmAction>
            )
          )}
        </div>

        <BasicInfoSection employee={employee} roles={roles} canUpdate={canUpdate} onSaved={refetchAll} />

        {passwordPlainText && (
          <section className="employee-detail-card" aria-label="كلمة المرور">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px", flexWrap: "wrap", gap: "8px" }}>
              <h2 style={{ margin: 0, display: "flex", alignItems: "center", gap: "6px" }}>
                <KeyRound size={17} />
                كلمة المرور
              </h2>
              {/* EMP-U04: Password reveal toggle and instant copy button with feedback */}
              <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                <button
                  type="button"
                  onClick={copyPassword}
                  className="btn-password-toggle"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                    padding: "4px 10px",
                    fontSize: "12px",
                    borderRadius: "0px",
                    background: copiedPassword ? "#edf7f0" : "#f4ece4",
                    color: copiedPassword ? "#0d5322" : "#4b2f22",
                    border: `1px solid ${copiedPassword ? "#9ad4a6" : "#dfd2c5"}`,
                    cursor: "pointer"
                  }}
                  title="نسخ كلمة المرور إلى الحافظة"
                >
                  {copiedPassword ? <Check size={14} /> : <Copy size={14} />}
                  {copiedPassword ? "تم النسخ!" : "نسخ كلمة المرور"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="btn-password-toggle"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    padding: "4px 10px",
                    fontSize: "12px",
                    borderRadius: "0px",
                    background: "#f4ece4",
                    color: "#4b2f22",
                    border: "1px solid #dfd2c5",
                    cursor: "pointer"
                  }}
                  title={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                >
                  {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  {showPassword ? "إخفاء" : "إظهار"}
                </button>
              </div>
            </div>
            <p className="password-reveal" dir="ltr" style={{ fontFamily: "monospace", letterSpacing: showPassword ? "normal" : "4px", fontSize: "14px" }}>
              {showPassword ? passwordPlainText : "••••••••"}
            </p>
          </section>
        )}

        <section className="employee-detail-card" aria-label="أجهزة الموظف">
          <h2>
            <Laptop size={17} />
            أجهزة الموظف
          </h2>
          <div className="employee-table-scroll">
            <table>
              <thead>
                <tr>
                  <th>الجهاز</th>
                  <th>بصمة الجهاز (Hash)</th>
                  <th>المتصفح</th>
                  <th>النظام</th>
                  <th>المحاولات</th>
                  <th>الحالة</th>
                  <th>آخر ظهور</th>
                  <th>القرار</th>
                </tr>
              </thead>
              <tbody>
                {devices.map((device) => (
                  <EmployeeDeviceRow
                    key={String(device.id)}
                    device={device}
                    canDecide={canDecide}
                    isRootAdmin={Boolean(isAdminEmployee || employee?.isRootAdmin)}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {devicesQuery.isLoading && <p className="employee-empty">جاري تحميل الأجهزة...</p>}
          {devicesQuery.isError && <p className="employee-alert error" role="alert">{devicesQuery.error?.message || "تعذر تحميل الأجهزة"}</p>}
          {!devicesQuery.isLoading && !devicesQuery.isError && devices.length === 0 && <p className="employee-empty">لم يسجل أي جهاز بعد</p>}
          <ServerPagination
            meta={devicesPageMeta}
            onPageChange={(next) => setDevicePage(next)}
            label="جهاز"
          />
        </section>

        {!isAdminEmployee && (
          <PermissionMatrixSection employeeId={String(employee.id)} employee={{ ...employee, matrix: details.data?.permissions }} roles={roles} canManage={canManageMatrix} onSaved={refetchAll} />
        )}

        {!isAdminEmployee && (
        <section className="employee-detail-card" aria-label="سجل الحضور">
          <h2>سجل الحضور</h2>
          <div className="employee-table-scroll">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>ساعة الحضور</th>
                  <th>ساعة الانصراف</th>
                  <th>الحالة</th>
                </tr>
              </thead>
              <tbody>
                {attendance.map((record) => (
                  <tr key={String(record.id || record.attendanceDate)}>
                    <td>{formatDate(record.attendanceDate)}</td>
                    <td>{formatTime(record.checkInAt)}</td>
                    <td>{formatTime(record.checkOutAt)}</td>
                    <td>{record.statusLabel || record.status || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {attendance.length === 0 && <p className="employee-empty">لا يوجد حضور مسجل</p>}
          <ServerPagination
            meta={attendancePageMeta}
            onPageChange={(next) => setAttendancePage(next)}
            label="حضور"
          />
        </section>
        )}

        {/* EMP-U20: Forensic audit diff timeline with CSV export */}
        <section className="employee-detail-card" aria-label="سجل الأنشطة">
          <h2>سجل الأنشطة</h2>
          <AuditDiffViewer events={asItems(details.data?.activity)} employeeName={employee.name || "employee"} />
          <ServerPagination
            meta={details.data?.activity?.pageMeta}
            onPageChange={(next) => setActivityPage(next)}
            label="نشاط"
          />
        </section>
      </div>
    </div>
  );
}
