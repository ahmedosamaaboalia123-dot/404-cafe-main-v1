/**
 * PRP-S13 & PRP-S18: KDS Connection Watchdog & Heartbeat Telemetry Service
 * Dispatches periodic heartbeats to the server and monitors network/socket health.
 */

import { preparationApi } from "../api/preparation.api";

class KdsConnectionWatchdog {
  constructor() {
    this.intervalId = null;
    this.statusListeners = new Set();
    this.currentStatus = "ONLINE"; // "ONLINE" | "RECONNECTING" | "OFFLINE"
    this.station = "default";
    this.stationName = "شاشة التحضير";
  }

  start({ station = "default", stationName = "شاشة التحضير", intervalMs = 45000 } = {}) {
    this.station = station;
    this.stationName = stationName;
    this.stop();

    // Initial ping
    this.sendPulse();

    this.intervalId = setInterval(() => {
      this.sendPulse();
    }, intervalMs);
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  async sendPulse() {
    try {
      await preparationApi.sendHeartbeat({
        station: this.station,
        stationName: this.stationName,
        meta: {
          userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "kds",
          screenW: typeof window !== "undefined" ? window.innerWidth : null,
          screenH: typeof window !== "undefined" ? window.innerHeight : null,
        },
      });
      this.setStatus("ONLINE");
    } catch {
      this.setStatus(typeof navigator !== "undefined" && !navigator.onLine ? "OFFLINE" : "RECONNECTING");
    }
  }

  setStatus(status) {
    if (this.currentStatus !== status) {
      this.currentStatus = status;
      this.notifyListeners();
    }
  }

  subscribe(listener) {
    this.statusListeners.add(listener);
    listener(this.currentStatus);
    return () => this.statusListeners.delete(listener);
  }

  notifyListeners() {
    for (const listener of this.statusListeners) {
      try {
        listener(this.currentStatus);
      } catch {
        // Ignore listener error
      }
    }
  }
}

export const kdsConnectionWatchdog = new KdsConnectionWatchdog();
