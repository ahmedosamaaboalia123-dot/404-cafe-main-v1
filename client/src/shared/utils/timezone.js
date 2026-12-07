import { appConfig } from "../../app/config.js";

export const DEFAULT_TIMEZONE = "Africa/Cairo";

/**
 * Returns the canonical system timezone injected via configuration.
 * HSB-S14: Centralized timezone configuration eliminating hardcoded strings.
 *
 * @returns {string} e.g. "Africa/Cairo"
 */
export function getSystemTimezone() {
  return appConfig?.timezone || DEFAULT_TIMEZONE;
}

/**
 * Validates whether a given timezone string is recognized by Intl.
 *
 * @param {string} tz
 * @returns {boolean}
 */
export function isValidTimezone(tz) {
  if (!tz || typeof tz !== "string") return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
