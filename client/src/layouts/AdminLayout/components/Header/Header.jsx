import React, { useEffect, useState, useContext, useRef, memo } from "react";
import { useLocation } from "react-router-dom";
import { useAuthStore } from "@/store/authStore";
import { isAdminRole } from "@/modules/auth/permissions/role";
import { getAdminSocket } from "@/services/realtime";
import { employeesApi } from "@/modules/admin/employees/api/employees.api";
import { useQueryClient } from "@tanstack/react-query";

import UserMenu from "./components/UserMenu";
import LiveClock from "./components/LiveClock";
import MenuButton from "./components/MenuButton";
import DesktopMenuButton from "./components/DesktopMenuButton";
import { resolveHeaderTitle } from "./headerTitles";
import { LayoutShellContext } from "../../context/LayoutShellContext";

import "./Header.css";

/**
 * Sovereign ERP Header Bar (ADR-08, ADR-40, HSB-F17 Zero-CLS, HSB-U01 RTL SSOT)
 * Anchored 3-zone layout:
 * - Start Zone (Right): Sidebar Toggle Buttons (Desktop & Mobile)
 * - Center Zone (Center): Sovereign Page Title & Fixed Zero-CLS Live Clock
 * - End Zone (Left): User Identity, Role, Quick Attendance & Actions
 */
function Header({
  onMenuToggle = () => {},
  isMobileSidebarOpen = false,
  onDesktopSidebarToggle = () => {},
  isDesktopSidebarOpen = true
}) {
  const location = useLocation();
  const queryClient = useQueryClient();
  const role = useAuthStore((state) => state.role);

  // HSB-C12: Context-driven title override from LayoutShellContext
  const { headerTitleOverride } = useContext(LayoutShellContext);

  // HSB-F12 & HSB-D07: Pathname-bound legacy fallback preventing title flash & race conditions
  const [legacyOverrideTitle, setLegacyOverrideTitle] = useState(null);
  const activePathnameRef = useRef(location.pathname);

  // HSB-F15: Auto-dismissing real-time device approval alert
  const [pendingDeviceAlert, setPendingDeviceAlert] = useState(null);
  const alertDismissTimerRef = useRef(null);

  useEffect(() => {
    activePathnameRef.current = location.pathname;
    setLegacyOverrideTitle(null);
  }, [location.pathname]);

  // HSB-C12 & HSB-D07: Pathname-bound listener ignoring stale unmounted route events
  useEffect(() => {
    const handler = (e) => {
      const detail = e?.detail;
      if (detail && typeof detail === "object" && detail.pathname) {
        if (detail.pathname !== activePathnameRef.current) return;
        setLegacyOverrideTitle(detail.title || null);
      } else {
        setLegacyOverrideTitle(typeof detail === "string" ? detail : detail?.title || null);
      }
    };
    window.addEventListener("page-title", handler);
    return () => window.removeEventListener("page-title", handler);
  }, []);

  // EMP-F04 & HSB-F15: Real-time device approval alert listener with auto-dismiss
  useEffect(() => {
    if (!isAdminRole(role)) return;
    const socket = getAdminSocket();
    if (!socket) return;

    const handleApprovalRequest = (data) => {
      const payload = data?.payload || data;
      if (payload?.deviceId) {
        if (alertDismissTimerRef.current) clearTimeout(alertDismissTimerRef.current);
        setPendingDeviceAlert({
          deviceId: payload.deviceId,
          employeeName: payload.employeeName || "موظف",
          deviceName: payload.deviceName || "جهاز جديد"
        });
        // Auto-dismiss after 15 seconds to keep the header clean
        alertDismissTimerRef.current = setTimeout(() => {
          setPendingDeviceAlert(null);
        }, 15000);
      }
    };

    socket.on("employee-device.pending-approval", handleApprovalRequest);
    socket.on("device.approval-requested", handleApprovalRequest);

    return () => {
      if (alertDismissTimerRef.current) clearTimeout(alertDismissTimerRef.current);
      socket.off("employee-device.pending-approval", handleApprovalRequest);
      socket.off("device.approval-requested", handleApprovalRequest);
    };
  }, [role]);

  const handleDeviceDecision = async (deviceId, status) => {
    if (alertDismissTimerRef.current) clearTimeout(alertDismissTimerRef.current);
    try {
      await employeesApi.updateDeviceStatus(deviceId, {
        status,
        reason:
          status === "APPROVED"
            ? "اعتماد فوري من شريط الهيدر"
            : "حظر فوري من شريط الهيدر",
        expectedVersion: 0
      });
      // HSB-D09: Target specific device queries instead of wiping entire employee directory
      queryClient.invalidateQueries({ queryKey: ["employees", "devices"] });
      queryClient.invalidateQueries({ queryKey: ["employee-devices"] });
      setPendingDeviceAlert(null);
    } catch (err) {
      console.error("Device decision failed:", err);
    }
  };

  // HSB-F06 & HSB-C12: Derive title from SSOT with context override and hierarchical fallback
  const staticTitle = resolveHeaderTitle(location.pathname);
  const activeTitle = headerTitleOverride || legacyOverrideTitle || staticTitle || "";

  return (
    <header className="header" role="banner" dir="rtl">
      {/* 1. Start Zone (Right in RTL): Navigation & Sidebar Toggles */}
      <div className="header__start header__right">
        <MenuButton onClick={onMenuToggle} isOpen={isMobileSidebarOpen} />
        <DesktopMenuButton
          onClick={onDesktopSidebarToggle}
          isOpen={isDesktopSidebarOpen}
        />
      </div>

      {/* 2. Center Zone: Structured Title Container & Zero-CLS Live Clock */}
      <div className="header__center">
        <div className="header__title-container">
          {pendingDeviceAlert ? (
            <div className="header__device-alert" role="alert">
              <span>
                🔔 اعتماد جهاز: {pendingDeviceAlert.employeeName} ({pendingDeviceAlert.deviceName})
              </span>
              <div className="header__device-alert-actions">
                <button
                  type="button"
                  className="header__device-alert-btn--approve"
                  onClick={() =>
                    handleDeviceDecision(pendingDeviceAlert.deviceId, "APPROVED")
                  }
                >
                  اعتماد
                </button>
                <button
                  type="button"
                  className="header__device-alert-btn--block"
                  onClick={() =>
                    handleDeviceDecision(pendingDeviceAlert.deviceId, "BLOCKED")
                  }
                >
                  حظر
                </button>
                <button
                  type="button"
                  className="header__device-alert-btn--dismiss"
                  onClick={() => setPendingDeviceAlert(null)}
                  title="إغلاق"
                  aria-label="إغلاق التنبيه"
                >
                  ✕
                </button>
              </div>
            </div>
          ) : (
            <h1 className="header__title" title={activeTitle || "لوحة التحكم"}>
              {activeTitle || "\u00A0"}
            </h1>
          )}
        </div>

        {/* HSB-F17: Anchored Clock Container preventing CLS */}
        <div className="header__clock-container">
          <LiveClock />
        </div>
      </div>

      {/* 3. End Zone (Left in RTL): User Menu, Role & Quick Attendance */}
      <div className="header__end header__left">
        <UserMenu />
      </div>
    </header>
  );
}

export default memo(Header);
