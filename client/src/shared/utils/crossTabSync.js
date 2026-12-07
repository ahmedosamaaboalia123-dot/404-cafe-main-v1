import { appConfig } from "../../app/config.js";

const BROADCAST_CHANNEL_NAME = "caffee_404_auth_session";
let channelInstance = null;
let storageListener = null;

/**
 * getBroadcastChannel - Safe singleton broadcast channel (HSB-D02)
 */
function getBroadcastChannel() {
  if (channelInstance) return channelInstance;
  if (typeof window !== "undefined" && "BroadcastChannel" in window) {
    try {
      channelInstance = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    } catch {
      channelInstance = null;
    }
  }
  return channelInstance;
}

/**
 * broadcastLogout - Emits session termination event to all other open browser tabs (HSB-D02)
 */
export function broadcastLogout() {
  const channel = getBroadcastChannel();
  if (channel) {
    try {
      channel.postMessage({ type: "AUTH_LOGOUT", timestamp: Date.now() });
    } catch (e) {
      console.warn("[crossTabSync] Broadcast postMessage failed:", e);
    }
  }
}

/**
 * initCrossTabSync - Subscribes current tab to cross-tab session teardown events (HSB-D02)
 * Triggers onLogout callback immediately when another tab logs out.
 */
export function initCrossTabSync(onLogout) {
  if (typeof window === "undefined" || typeof onLogout !== "function") {
    return () => {};
  }

  const channel = getBroadcastChannel();

  const handleMessage = (event) => {
    if (event?.data?.type === "AUTH_LOGOUT") {
      onLogout();
    }
  };

  if (channel) {
    channel.addEventListener("message", handleMessage);
  }

  // Fallback: window storage event fires on other tabs when localStorage is modified
  storageListener = (event) => {
    const tokenKey = appConfig?.tokenKey || "access_token";
    if (event?.key === tokenKey && !event.newValue && event.oldValue) {
      onLogout();
    }
  };

  window.addEventListener("storage", storageListener);

  return () => {
    if (channel) {
      channel.removeEventListener("message", handleMessage);
    }
    if (storageListener) {
      window.removeEventListener("storage", storageListener);
    }
  };
}

export default {
  broadcastLogout,
  initCrossTabSync,
};
