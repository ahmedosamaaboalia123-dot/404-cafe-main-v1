/**
 * PRP-S17: Local Storage Adapter for KDS Screen & Station Preferences
 */

const STORAGE_KEY = "caffee404:kds:station_settings";

export const DEFAULT_KDS_SETTINGS = Object.freeze({
  station: "all", // "all" | "barista" | "kitchen" | "bakery"
  stationName: "شاشة التحضير",
  soundEnabled: true,
  soundVolume: 0.8,
  highContrast: false,
  cardDensity: "normal", // "normal" | "compact" | "spacious"
  viewMode: "grid", // "grid" | "carousel" (PRP-F20: Horizontal Queue View)
  showBatchBar: true, // PRP-F11: Item Batch Aggregation Bar
  autoDismissReadyMinutes: 10,
});

export const kdsStorageAdapter = {
  loadSettings() {
    if (typeof window === "undefined" || !window.localStorage) {
      return { ...DEFAULT_KDS_SETTINGS };
    }
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_KDS_SETTINGS };
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_KDS_SETTINGS, ...parsed };
    } catch {
      return { ...DEFAULT_KDS_SETTINGS };
    }
  },

  saveSettings(patch = {}) {
    if (typeof window === "undefined" || !window.localStorage) {
      return;
    }
    try {
      const current = this.loadSettings();
      const updated = { ...current, ...patch };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      return updated;
    } catch {
      // Ignore quota errors
    }
  },
};
