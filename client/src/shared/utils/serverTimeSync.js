/**
 * serverTimeSync - Server Time Drift Skew Offset Synchronization (HSB-D08 & HSB-D15)
 * Calculates and maintains the clock skew between client browser and backend server API.
 * Ensures financial ERP timestamps and live clock reflect server authority even if
 * client device clock is drifted, biased, or misconfigured.
 */

let serverSkewMs = 0;

/**
 * updateServerTimeSkew - Updates the calculated time skew from an HTTP Date header or epoch
 * @param {string|number|Date} serverTimeInput - Value of HTTP Date response header or epoch
 * @returns {number} The updated skew in milliseconds
 */
export function updateServerTimeSkew(serverTimeInput) {
  if (!serverTimeInput) return serverSkewMs;

  try {
    const serverEpoch = new Date(serverTimeInput).getTime();
    if (!isNaN(serverEpoch) && serverEpoch > 0) {
      serverSkewMs = serverEpoch - Date.now();
    }
  } catch (err) {
    console.warn("[serverTimeSync] Failed to parse server time:", err);
  }

  return serverSkewMs;
}

/**
 * getServerTimeSkew - Retrieves the current active clock skew in milliseconds
 * @returns {number}
 */
export function getServerTimeSkew() {
  return serverSkewMs;
}

/**
 * getSyncedServerDate - Returns a Date object adjusted by the active server skew offset
 * @returns {Date}
 */
export function getSyncedServerDate() {
  return new Date(Date.now() + serverSkewMs);
}

/**
 * resetServerTimeSkew - Resets the skew offset to 0 (primarily for testing)
 */
export function resetServerTimeSkew() {
  serverSkewMs = 0;
}

export default {
  updateServerTimeSkew,
  getServerTimeSkew,
  getSyncedServerDate,
  resetServerTimeSkew,
};
