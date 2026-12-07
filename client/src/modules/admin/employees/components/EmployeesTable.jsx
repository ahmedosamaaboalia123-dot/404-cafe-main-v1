import React from "react";
import { useNavigate } from "react-router-dom";
import { Eye, Pencil, ShieldCheck, Trash2, Unlock, Vault } from "lucide-react";
import { ConfirmAction } from "@/shared/components";
import { useAuthStore } from "@/store/authStore";
import { can } from "@/modules/auth/permissions/permission";
import { useDeleteEmployee, useUnlockEmployee } from "../hooks/employee.mutations";
import { useOptimisticAction } from "../hooks/useOptimisticAction";

const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("ar-EG");
};

function EmployeeRowActions({ employee, onView }) {
  const navigate = useNavigate();
  const canUpdate = can(useAuthStore((s) => s.permissions), "employees.update");
  const currentEmployeeId = useAuthStore((s) => s.employee?.id);
  const isSelf = String(currentEmployeeId ?? "") === String(employee.id);
  const isRootAdmin = Boolean(
    employee.isRootAdmin ||
    employee.roleName === "Admin" ||
    employee.name === "Admin" ||
    (employee.roleLevel ?? 0) >= 100
  );

  const mutation = useDeleteEmployee();
  const unlockMutation = useUnlockEmployee();
  // EMP-C10: Centralized OCC 409 conflict handling hook
  const { ConflictDialogElement } = useOptimisticAction([mutation, unlockMutation]);

  const isLockedOut = Boolean(
    employee.isLockedOut ||
    (employee.lockoutUntil && new Date(employee.lockoutUntil) > new Date())
  );

  const open = () => {
    const sid = String(employee.id);
    if (typeof onView === "function") onView(sid);
    else navigate(`/admin/employees/${sid}`);
  };

  const handleDelete = () => {
    return mutation.mutateAsync({
      employeeId: String(employee.id),
      expectedVersion: Number(employee.version ?? 0),
    });
  };

  const handleUnlock = () => {
    return unlockMutation.mutateAsync(String(employee.id));
  };

  return (
    <div style={{ display: "flex", gap: "6px", flexWrap: "nowrap", whiteSpace: "nowrap", alignItems: "center" }}>
      <button type="button" className="employee-view" onClick={open}>
        <Eye size={13} />
        فتح
      </button>
      {canUpdate && (
        <button
          type="button"
          className="employee-view"
          style={{ background: "#eef6ff", borderColor: "#cfe2ff", color: "#1a5fb4" }}
          onClick={open}
        >
          <Pencil size={13} />
          تعديل
        </button>
      )}
      {/* EMP-U18: Administrative immediate account unlock button */}
      {isLockedOut && canUpdate && (
        <ConfirmAction
          triggerClassName="employee-view"
          style={{ background: "#fef3c7", borderColor: "#fde68a", color: "#92400e" }}
          title="فك قفل الحساب"
          message={`هل ترغب في فك قفل حساب ${employee.name} وتصفير محاولات تسجيل الدخول الفاشلة فورياً؟`}
          confirmLabel="فك القفل الآن"
          pending={unlockMutation.isPending}
          onConfirm={handleUnlock}
        >
          <Unlock size={13} />
          فك القفل
        </ConfirmAction>
      )}
      {canUpdate && !isSelf && (
        isRootAdmin ? (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "3px 8px",
              fontSize: "11px",
              fontWeight: "bold",
              borderRadius: "0px",
              background: "#fff3cd",
              color: "#856404",
              border: "1px solid #ffeeba",
              whiteSpace: "nowrap",
              flexShrink: 0
            }}
            title="مسؤول النظام الأساسي محمي ولا يمكن أرشفته"
          >
            <ShieldCheck size={13} />
            محمي
          </span>
        ) : (
          /* EMP-F02: Ban hard delete and enforce soft delete / archival */
          <ConfirmAction
            danger
            triggerClassName="employee-delete"
            title="أرشفة الموظف"
            message={`سيتم أرشفة حساب ${employee.name} وإلغاء جلساته النشطة فورياً مع الحفاظ على كافة القيود التاريخية والمحاسبية.`}
            confirmLabel="أرشفة الموظف"
            pending={mutation.isPending}
            onConfirm={handleDelete}
          >
            <Trash2 size={13} />
            أرشفة
          </ConfirmAction>
        )
      )}
      {ConflictDialogElement}
    </div>
  );
}

export default function EmployeesTable({ employees = [], roles = [], loading = false, isLoading = false, page = 1, onView }) {
  const busy = Boolean(loading || isLoading);
  const rows = Array.isArray(employees) ? employees : [];

  // EMP-C12: Direct O(1) read using pre-resolved roleName from server DTO
  const roleNameOf = (employee) => {
    if (employee?.roleName) return employee.roleName;
    const found = (Array.isArray(roles) ? roles : []).find((role) => String(role.id) === String(employee?.roleId));
    return found?.name || "—";
  };

  return (
    <section className="employee-table-card" aria-label="قائمة الموظفين" style={{ borderRadius: "0px" }}>
      <div className="employee-card-title">
        <h2>قائمة الموظفين</h2>
        <span className="tabular-num">{rows.length}</span>
      </div>
      <div className="employee-table-scroll" style={{ borderRadius: "0px" }}>
        <table>
          <thead>
            <tr>
              <th>الكود</th>
              <th>الاسم</th>
              <th>الهاتف</th>
              <th>المنصب</th>
              <th>الدور</th>
              <th>الأجر</th>
              <th>الحالة</th>
              <th>آخر دخول</th>
              <th style={{ width: "220px", minWidth: "220px" }}>الإجراء</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((employee, index) => (
              <tr key={String(employee.id)}>
                <td className="tabular-num" style={{ fontFamily: "monospace", fontSize: "11px", color: "#685448" }}>
                  {employee.employeeCode || `EMP-${String((page - 1) * 10 + index + 1).padStart(3, "0")}`}
                </td>
                <td>
                  <div style={{ fontWeight: 600 }}>{employee.name || `موظف ${(page - 1) * 10 + index + 1}`}</div>
                </td>
                <td className="tabular-num" dir="ltr" style={{ textAlign: "right" }}>
                  {employee.phone ? (
                    <span style={{ fontSize: "11.5px", color: "#2563eb", fontFamily: "monospace" }}>
                      {employee.phone}
                    </span>
                  ) : (
                    <span style={{ color: "#9ca3af" }}>—</span>
                  )}
                </td>
                <td>{employee.position || "—"}</td>
                <td>
                  <span style={{ fontWeight: 500 }}>{roleNameOf(employee)}</span>
                </td>
                <td className="tabular-num" style={{ fontWeight: "bold", color: "#166534" }}>
                  {employee.wage !== undefined && employee.wage !== null ? (
                    <span>{Number(employee.wage).toLocaleString("ar-EG")} ج.م/س</span>
                  ) : (
                    <span style={{ color: "#9ca3af" }}>—</span>
                  )}
                </td>
                <td>
                  <span className={`employee-status employee-status--${String(employee.status || "INACTIVE").toLowerCase()}`} style={{ borderRadius: "0px" }}>
                    {employee.statusLabel || (employee.status === "ACTIVE" ? "نشط" : "موقوف")}
                  </span>
                  {/* EMP-U18: Account lockout badge with remaining minutes */}
                  {Boolean(employee.isLockedOut || (employee.lockoutUntil && new Date(employee.lockoutUntil) > new Date())) && (
                    <span
                      className="employee-status employee-status--locked"
                      style={{
                        marginRight: "4px",
                        borderRadius: "0px",
                        background: "#faeaeb",
                        color: "#8a1318",
                        border: "1px solid #f2b8bb"
                      }}
                      title={`الحساب مقفول مؤقتاً (${employee.failedLoginAttempts || 0} محاولات خاطئة)`}
                    >
                      مقفول ({employee.lockoutRemainingMinutes || 15} د)
                    </span>
                  )}
                  {Boolean(employee.hasOpenDrawer || employee.hasActiveShift) && (
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "3px",
                        marginRight: "6px",
                        padding: "2px 6px",
                        fontSize: "11px",
                        borderRadius: "0px",
                        background: "#e8f4fd",
                        color: "#0c5460",
                        border: "1px solid #bee5eb"
                      }}
                      title="يوجد درج مفتوح باسم الموظف"
                    >
                      <Vault size={12} />
                      درج مفتوح
                    </span>
                  )}
                </td>
                <td className="tabular-num" style={{ fontSize: "11px" }}>{formatDateTime(employee.lastLoginAt)}</td>
                <td style={{ width: "220px", minWidth: "220px", whiteSpace: "nowrap" }}>
                  <EmployeeRowActions employee={employee} onView={onView} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {busy && <p className="employee-empty">جاري تحميل الموظفين...</p>}
      {!busy && rows.length === 0 && <p className="employee-empty">لا يوجد موظفون</p>}
    </section>
  );
}
