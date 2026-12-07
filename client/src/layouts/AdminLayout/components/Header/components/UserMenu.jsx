import React, { useRef, useState, useEffect } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useShallow } from "zustand/react/shallow";
import { useAuthStore } from "@/store/authStore";
import { authService } from "@/modules/auth/services/authService";
import { getAdminSocket } from "@/services/realtime";
import { useCheckOut } from "@/modules/auth/hooks/useCheckOut";
import { useCheckIn } from "@/modules/auth/hooks/useCheckIn";
import { isAdminRole } from "@/modules/auth/permissions/role";
import { getRoleDisplayName } from "../utils/roleLabels";
import AttendanceConfirmModal from "./AttendanceConfirmModal";
import UserAvatar from "./UserAvatar";

import {
  Clock3,
  LogIn,
  LogOut
} from "lucide-react";

/**
 * Sovereign ERP User Menu & Quick Attendance Actions (ADR-08 & ADR-40)
 * HSB-F02: Atomic setCurrentAttendance
 * HSB-F03: Non-blocking ERP AttendanceConfirmModal
 * HSB-F15: Auto-dismissing attendance notifications (4000ms)
 * HSB-F16 & HSB-C20: Defensive role localization with getRoleDisplayName
 */
function UserMenu() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  // HSB-C07: Consolidated Zustand subscriptions via useShallow preventing re-render churn
  const { clearAuth, setCurrentAttendance, currentAttendance, employee, role } = useAuthStore(
    useShallow((state) => ({
      clearAuth: state.clearAuth,
      setCurrentAttendance: state.setCurrentAttendance,
      currentAttendance: state.currentAttendance,
      employee: state.employee,
      role: state.role
    }))
  );

  // HSB-F14: In-flight state preventing duplicate logout requests
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  // HSB-D10: Immediate synchronous in-flight lock preventing double-clicks and race conditions
  const isOperatingRef = useRef(false);
  const dismissTimerRef = useRef(null);

  // HSB-F15: Auto-dismissing status and alert messages (4000ms)
  const [attendanceMessage, setAttendanceMessage] = useState(null);

  const showDismissibleMessage = (text, isError = false) => {
    if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
    setAttendanceMessage({ text, isError });
    dismissTimerRef.current = setTimeout(() => {
      setAttendanceMessage(null);
    }, 4000);
  };

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
    };
  }, []);

  // HSB-D17: Clear transient attendance messages immediately on navigation
  useEffect(() => {
    if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
    setAttendanceMessage(null);
  }, [location.pathname]);

  // HSB-D13: Real-time Socket synchronization when server closes shift / attendance via cron
  useEffect(() => {
    const socket = getAdminSocket();
    if (!socket) return;

    const handleAttendanceClosed = (data) => {
      const payload = data?.payload || data;
      const targetEmpId = String(payload?.employeeId || "");
      const targetAttId = String(payload?.attendanceId || "");
      const currentEmpId = String(employee?.id || employee?._id || "");
      const currentAttId = String(currentAttendance?.id || currentAttendance?._id || "");

      // If event affects current employee or active record, close local attendance
      if (
        !targetEmpId ||
        targetEmpId === currentEmpId ||
        targetAttId === currentAttId
      ) {
        setCurrentAttendance(null);
        // HSB-D09: Scoped query invalidation targeting attendance only
        queryClient.invalidateQueries({ queryKey: ["attendance"] });
        showDismissibleMessage("تم إغلاق الوردية والحضور من قِبل النظام", false);
      }
    };

    socket.on("attendance.closed", handleAttendanceClosed);
    socket.on("attendance.checked-out", handleAttendanceClosed);
    socket.on("shift.closed", handleAttendanceClosed);

    return () => {
      socket.off("attendance.closed", handleAttendanceClosed);
      socket.off("attendance.checked-out", handleAttendanceClosed);
      socket.off("shift.closed", handleAttendanceClosed);
    };
  }, [employee?.id, employee?._id, currentAttendance?.id, currentAttendance?._id, queryClient, setCurrentAttendance]);

  // Window focus reconciliation: check for fresh state upon tab focus
  useEffect(() => {
    const handleFocus = () => {
      queryClient.invalidateQueries({ queryKey: ["attendance"] });
    };
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [queryClient]);

  // HSB-F03: Sovereign non-blocking ERP Modal State
  const [modalConfig, setModalConfig] = useState({
    isOpen: false,
    type: "checkin",
    title: "",
    message: "",
    confirmLabel: "",
    onConfirm: null
  });

  const closeModal = () => {
    setModalConfig((prev) => ({ ...prev, isOpen: false }));
  };

  const checkIn = useCheckIn({
    onMutate: async () => {
      // HSB-D01: Cancel outgoing attendance refetches to prevent cache collision
      await queryClient.cancelQueries({ queryKey: ["attendance"] });
      const previousAttendance = currentAttendance;
      // Optimistically set status
      setCurrentAttendance({
        id: "temp-optimistic-checkin",
        status: "OPEN",
        checkInTime: new Date().toISOString()
      });
      return { previousAttendance };
    },
    onSuccess: (data) => {
      const record = data?.record || data;
      // HSB-F02: Atomic store update preventing state mutation leaks
      setCurrentAttendance(record);
      // HSB-D09: Scoped query invalidation targeting attendance only
      queryClient.invalidateQueries({ queryKey: ["attendance"] });
      showDismissibleMessage("تم تسجيل الحضور بنجاح", false);
    },
    onError: (err, _variables, context) => {
      // Rollback optimistic update
      if (context?.previousAttendance !== undefined) {
        setCurrentAttendance(context.previousAttendance);
      }
      const msg =
        err?.response?.data?.error?.messageAr ||
        err?.response?.data?.message ||
        err?.messageAr ||
        err?.message ||
        "تعذر تسجيل الحضور";
      showDismissibleMessage(msg, true);
    }
  });

  const checkOut = useCheckOut({
    onMutate: async () => {
      // HSB-D01: Cancel outgoing attendance refetches to prevent cache collision
      await queryClient.cancelQueries({ queryKey: ["attendance"] });
      const previousAttendance = currentAttendance;
      // Optimistically clear active attendance
      setCurrentAttendance(null);
      return { previousAttendance };
    },
    onSuccess: (data) => {
      // HSB-F02: Atomic store update
      setCurrentAttendance(null);
      // HSB-D09: Scoped query invalidation targeting attendance only
      queryClient.invalidateQueries({ queryKey: ["attendance"] });
      const timeStr = data?.checkOutAt
        ? new Date(data.checkOutAt).toLocaleTimeString("ar-EG-u-nu-latn", {
            hour: "2-digit",
            minute: "2-digit",
            timeZone: "Africa/Cairo"
          })
        : null;
      showDismissibleMessage(
        `تم تسجيل الانصراف${timeStr ? ` الساعة ${timeStr}` : ""}`,
        false
      );
    },
    onError: (err, _variables, context) => {
      // Rollback optimistic update
      if (context?.previousAttendance !== undefined) {
        setCurrentAttendance(context.previousAttendance);
      }
      const msg =
        err?.response?.data?.error?.messageAr ||
        err?.response?.data?.message ||
        err?.messageAr ||
        err?.message ||
        "تعذر تسجيل الانصراف";
      showDismissibleMessage(msg, true);
    }
  });

  // HSB-C17: Standardized Cairo timezone and Western Arabic digits
  const checkInTime = currentAttendance?.checkInTime
    ? new Date(currentAttendance.checkInTime).toLocaleTimeString("ar-EG-u-nu-latn", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Africa/Cairo"
      })
    : null;

  const hasOpenAttendance =
    Boolean(currentAttendance) &&
    String(currentAttendance.status || "OPEN").toUpperCase() !== "CLOSED";

  // Attendance actions are for non-admin operational employees
  const canCheckIn = !isAdminRole(role) && !hasOpenAttendance;
  const canCheckOut = !isAdminRole(role) && hasOpenAttendance;

  // HSB-F03: Non-blocking confirmation flow replacing native browser confirm dialogs
  const registerCheckIn = () => {
    if (isOperatingRef.current || checkIn.isPending) return;
    setModalConfig({
      isOpen: true,
      type: "checkin",
      title: "تأكيد تسجيل الحضور",
      message: "هل ترغب في تسجيل بدء حضورك في وردية العمل الحالية؟",
      confirmLabel: "تسجيل الحضور",
      onConfirm: () => {
        closeModal();
        isOperatingRef.current = true;
        checkIn.mutate(undefined, {
          onSettled: () => {
            isOperatingRef.current = false;
          }
        });
      }
    });
  };

  // HSB-F03: Non-blocking confirmation flow replacing native browser dialogs
  const registerCheckOut = () => {
    if (isOperatingRef.current || checkOut.isPending) return;
    const attendanceId = currentAttendance?.id || currentAttendance?._id;

    if (!attendanceId) {
      setModalConfig({
        isOpen: true,
        type: "alert",
        title: "تنبيه النظام",
        message: "لا يوجد حضور مفتوح لتسجيل الانصراف.",
        confirmLabel: "حسناً",
        onConfirm: closeModal
      });
      return;
    }

    setModalConfig({
      isOpen: true,
      type: "checkout",
      title: "تأكيد تسجيل الانصراف",
      message: "هل ترغب في إنهاء الوردية وتسجيل الانصراف الآن؟",
      confirmLabel: "تسجيل الانصراف",
      onConfirm: () => {
        closeModal();
        isOperatingRef.current = true;
        // HSB-C13: Concurrency parameter expectedVersion is encapsulated inside useCheckOut
        checkOut.mutate(
          { attendanceId: String(attendanceId) },
          {
            onSettled: () => {
              isOperatingRef.current = false;
            }
          }
        );
      }
    });
  };

  const logout = async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    try {
      // HSB-C06 & HSB-D06: Encapsulated session teardown with Socket-First disconnect
      await authService.terminateSession();
      // HSB-F01: Purge React Query cache completely to prevent sensitive data leaks
      queryClient.clear();
      clearAuth();
      navigate("/login", { replace: true });
    } catch (e) {
      console.warn("Logout error:", e);
      queryClient.clear();
      clearAuth();
      navigate("/login", { replace: true });
    } finally {
      setIsLoggingOut(false);
    }
  };

  const employeeName = employee?.name || "مستخدم النظام";
  const roleDisplayName = getRoleDisplayName(role);

  return (
    <div className="user-menu" dir="rtl">
      {/* HSB-S18 & HSB-U15: Deterministic User Avatar Component */}
      <UserAvatar
        name={employeeName}
        id={employee?.id || employee?._id}
        role={roleDisplayName}
        className="user-menu__avatar-badge"
        initialsClassName="user-menu__avatar-initials"
      />

      {/* Employee Identity & Localized Role */}
      <div className="user-menu__info">
        <h4 className="user-menu__name" title={employeeName}>
          {employeeName}
        </h4>
        <span className="user-menu__role" title={roleDisplayName}>
          {roleDisplayName}
        </span>
      </div>

      {/* Attendance Actions & Logout */}
      <div className="user-menu__actions">
        {!isAdminRole(role) &&
          (hasOpenAttendance ? (
            <span
              className="user-menu__status-pill is-online"
              title={`مسجل حضور منذ ${checkInTime || "--:--"}`}
            >
              🟢 حاضر منذ {checkInTime || "--:--"}
            </span>
          ) : (
            <span className="user-menu__status-pill is-offline">⚪ غير مسجل</span>
          ))}

        {canCheckIn && (
          <button
            type="button"
            className="user-menu__checkin"
            onClick={registerCheckIn}
            disabled={checkIn.isPending}
            aria-label="تسجيل الحضور"
            title="تسجيل الحضور السريع"
          >
            <LogIn size={15} aria-hidden="true" />
            <span>{checkIn.isPending ? "جاري التسجيل..." : "تسجيل حضور"}</span>
          </button>
        )}

        {canCheckOut && (
          <button
            type="button"
            className="user-menu__checkout"
            onClick={registerCheckOut}
            disabled={checkOut.isPending}
            aria-label="تسجيل الانصراف"
            title="تسجيل الانصراف السريع"
          >
            <Clock3 size={15} aria-hidden="true" />
            <span>{checkOut.isPending ? "جاري التسجيل..." : "تسجيل انصراف"}</span>
          </button>
        )}

        <button
          type="button"
          className="user-menu__logout"
          onClick={logout}
          disabled={isLoggingOut}
          aria-label="تسجيل الخروج"
          title="تسجيل الخروج من النظام"
        >
          <LogOut size={15} aria-hidden="true" />
          <span>{isLoggingOut ? "جارٍ الخروج..." : "تسجيل الخروج"}</span>
        </button>
      </div>

      {/* HSB-F15: Auto-dismissing Attendance Message */}
      {attendanceMessage && (
        <span
          className={`user-menu__attendance-message ${
            attendanceMessage.isError ? "is-error" : ""
          }`}
          role={attendanceMessage.isError ? "alert" : "status"}
        >
          {attendanceMessage.text}
        </span>
      )}

      {/* HSB-F03: Non-blocking ERP Attendance Confirmation Modal */}
      <AttendanceConfirmModal
        isOpen={modalConfig.isOpen}
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        confirmLabel={modalConfig.confirmLabel}
        isPending={checkIn.isPending || checkOut.isPending}
        onConfirm={modalConfig.onConfirm}
        onClose={closeModal}
      />
    </div>
  );
}

export default UserMenu;
