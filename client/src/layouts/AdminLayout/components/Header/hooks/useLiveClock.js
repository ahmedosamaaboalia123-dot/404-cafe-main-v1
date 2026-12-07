import { useState, useEffect } from "react";
import { getSystemTimezone } from "../../../../../shared/utils/timezone.js";
import { getSyncedServerDate } from "../../../../../shared/utils/serverTimeSync.js";

// Cache formatters by timezone to eliminate redundant Intl instantiation (HSB-C08, HSB-S14)
const formattersCache = new Map();

function getOrCreateFormatters(timeZone = getSystemTimezone()) {
  let formatters = formattersCache.get(timeZone);
  if (!formatters) {
    formatters = {
      timeFormatter: new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true,
        timeZone,
      }),
      weekdayFormatter: new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
        weekday: "long",
        timeZone,
      }),
      dateFormatter: new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone,
      }),
    };
    formattersCache.set(timeZone, formatters);
  }
  return formatters;
}

// Low-Allocation Day & Date Cache (HSB-C08)
// Caches static weekday and date strings per day, preventing 57,000+ GC allocations per shift.
let cachedDayKey = null;
let cachedDateParts = { weekday: "", date: "" };

function getCachedDateParts(date, formatters) {
  const dayKey = date.toDateString();
  if (dayKey !== cachedDayKey) {
    cachedDayKey = dayKey;
    cachedDateParts = {
      weekday: formatters.weekdayFormatter.format(date),
      date: formatters.dateFormatter.format(date),
    };
  }
  return cachedDateParts;
}

export function formatClockDate(date = getSyncedServerDate(), customTimezone) {
  const formatters = getOrCreateFormatters(customTimezone || getSystemTimezone());
  const { weekday, date: dateStr } = getCachedDateParts(date, formatters);
  return {
    time: formatters.timeFormatter.format(date),
    weekday,
    date: dateStr,
  };
}

/**
 * useLiveClock - Low-Allocation Hook for Cairo timekeeping (HSB-C08, HSB-C19 & HSB-S14)
 * HSB-D08: Server Time Drift Skew Offset Sync prevents local device clock bias.
 * HSB-D15: Aligns interval phase to the true second boundary to prevent clock jitter and drift.
 * HSB-D14: Strictly cleans up timers on unmount to prevent memory leaks.
 */
export function useLiveClock(customTimezone) {
  const [formatted, setFormatted] = useState(() => formatClockDate(getSyncedServerDate(), customTimezone));

  useEffect(() => {
    let timerId;
    let timeoutId;

    const tick = () => {
      setFormatted(formatClockDate(getSyncedServerDate(), customTimezone));
    };

    // Phase alignment: wait until the exact start of the next second (HSB-D15)
    const msUntilNextSecond = 1000 - (Date.now() % 1000);
    timeoutId = setTimeout(() => {
      tick();
      timerId = setInterval(tick, 1000);
    }, msUntilNextSecond);

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      if (timerId) clearInterval(timerId);
    };
  }, [customTimezone]);

  return formatted;
}

export default useLiveClock;
