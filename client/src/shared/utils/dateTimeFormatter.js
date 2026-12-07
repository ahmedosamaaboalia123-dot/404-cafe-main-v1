import { getSystemTimezone } from './timezone.js';

/**
 * AUD-F07 & HSB-S14: Client-side DateTime Formatter
 * Consistently renders timestamps using centralized timezone injection
 * with Arabic indicators (ص/م) and tabular-nums alignment.
 */

export function formatCairoDateTime(dateInput, customTimezone) {
  if (!dateInput) return { dateStr: '—', timeStr: '—', fullStr: '—' };

  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) {
    return { dateStr: String(dateInput), timeStr: '—', fullStr: String(dateInput) };
  }

  const timeZone = customTimezone || getSystemTimezone();
  const options = {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  };

  try {
    const formatter = new Intl.DateTimeFormat('ar-EG', options);
    const parts = formatter.formatToParts(date);
    const getPart = (type) => parts.find((p) => p.type === type)?.value || '';

    const year = getPart('year');
    const month = getPart('month');
    const day = getPart('day');
    const hour = getPart('hour');
    const minute = getPart('minute');
    const second = getPart('second');
    const dayPeriod = getPart('dayPeriod') || (date.getUTCHours() >= 10 ? 'م' : 'ص');

    const dateStr = `${year}/${month}/${day}`;
    const timeStr = `${hour}:${minute}:${second} ${dayPeriod}`;
    const fullStr = `${dateStr} ${timeStr}`;

    return { dateStr, timeStr, fullStr };
  } catch (err) {
    // Fallback if Intl timeZone fails
    return {
      dateStr: date.toLocaleDateString('ar-EG'),
      timeStr: date.toLocaleTimeString('ar-EG'),
      fullStr: date.toLocaleString('ar-EG')
    };
  }
}

export default formatCairoDateTime;
