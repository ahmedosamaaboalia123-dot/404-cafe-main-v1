import { BROWSER_SESSION_KEY } from "../../modules/auth/services/browserSession.js";

// Legacy compatibility: the shared non-secret generation change is the
// authoritative notification, never a persisted/broadcast bearer token.
export function broadcastLogout() {}
export function initCrossTabSync(onLogout) {
  if (typeof window === "undefined" || typeof onLogout !== "function") return () => {};
  const listener = event => {
    if ((event.key === BROWSER_SESSION_KEY || event.key === null) && event.oldValue !== event.newValue) onLogout();
  };
  window.addEventListener("storage",listener);
  return () => window.removeEventListener("storage",listener);
}
export default {broadcastLogout,initCrossTabSync};