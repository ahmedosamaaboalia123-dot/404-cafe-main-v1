import { authApi } from "../api/auth.api";
import { appConfig } from "../../../app/config";
import { disconnectAdminSocket } from "../../../services/realtime";
import { broadcastLogout } from "../../../shared/utils/crossTabSync";

let isTerminatingSession = false;

export const authService = {
  bootstrap: authApi.bootstrap,
  logout: authApi.logout,

  /**
   * isTerminating - Guard checking if session teardown is currently in progress (HSB-S11)
   */
  isTerminating: () => isTerminatingSession,

  /**
   * terminateSession - Sovereign Session Teardown & Purge (HSB-C06, HSB-D06, HSB-D02, HSB-D11)
   * 1. HSB-D06: Socket-First Teardown - disconnects WebSocket cleanly BEFORE clearing auth
   *    tokens to prevent unhandled 401 reconnection loops and zombie sockets.
   * 2. HSB-D11: Remote logout notification with navigator.sendBeacon fail-safe fallback.
   * 3. HSB-C06: Encapsulates localStorage token clearing away from presentation components.
   * 4. HSB-D02: Emits cross-tab broadcast event to synchronize teardown across all open tabs.
   */
  terminateSession: async () => {
    isTerminatingSession = true;

    // 1. Socket-First teardown: disconnect socket before touching tokens (HSB-D06)
    try {
      if (typeof disconnectAdminSocket === "function") {
        disconnectAdminSocket();
      }
    } catch (e) {
      console.warn("[authService] Socket disconnection ignored:", e);
    }

    // 2. Remote logout request (graceful fail-safe with sendBeacon fallback - HSB-D11)
    let refreshToken = null;
    try {
      if (typeof localStorage !== "undefined" && appConfig?.refreshTokenKey) {
        refreshToken = localStorage.getItem(appConfig.refreshTokenKey);
      }
    } catch {}

    if (refreshToken) {
      try {
        await authApi.logout(refreshToken);
      } catch (err) {
        console.warn("[authService] Standard remote logout notification failed, attempting sendBeacon fallback:", err);
        // HSB-D11: Offline / Page-unload resilient logout via navigator.sendBeacon
        try {
          if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
            const apiBase = appConfig?.apiBaseUrl || "/api/v1";
            const beaconUrl = `${apiBase}/auth/logout`;
            const blob = new Blob([JSON.stringify({ refreshToken })], { type: "application/json" });
            navigator.sendBeacon(beaconUrl, blob);
          }
        } catch (beaconErr) {
          console.warn("[authService] sendBeacon fallback failed:", beaconErr);
        }
      }
    }

    // 3. Purge storage tokens atomically (HSB-C06)
    try {
      if (typeof localStorage !== "undefined") {
        if (appConfig?.tokenKey) localStorage.removeItem(appConfig.tokenKey);
        if (appConfig?.refreshTokenKey) localStorage.removeItem(appConfig.refreshTokenKey);
        localStorage.removeItem("auth_session");
      }
    } catch (e) {
      console.warn("[authService] Token eviction warning:", e);
    }

    // 4. Cross-tab synchronization broadcast (HSB-D02)
    try {
      broadcastLogout();
    } catch (broadcastErr) {
      console.warn("[authService] Cross-tab broadcast warning:", broadcastErr);
    } finally {
      isTerminatingSession = false;
    }
  },
};

export default authService;
