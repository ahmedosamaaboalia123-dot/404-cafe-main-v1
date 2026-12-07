import { DateTime } from 'luxon';

/**
 * AUD-F07: Canonical Cairo DateTime Formatter
 * Enforces Africa/Cairo timezone across all server modules.
 */
export function formatCairoAuditDateTime(dateInput) {
  if (!dateInput) {
    return {
      dateStr: '-',
      timeStr: '-',
      fullStr: '-',
      iso: null
    };
  }

  let dt;
  if (dateInput instanceof Date) {
    dt = DateTime.fromJSDate(dateInput).setZone('Africa/Cairo');
  } else if (typeof dateInput === 'string' || typeof dateInput === 'number') {
    dt = DateTime.fromISO(String(dateInput), { zone: 'Africa/Cairo' });
    if (!dt.isValid) {
      dt = DateTime.fromMillis(Number(dateInput), { zone: 'Africa/Cairo' });
    }
  }

  if (!dt || !dt.isValid) {
    return {
      dateStr: String(dateInput),
      timeStr: '-',
      fullStr: String(dateInput),
      iso: null
    };
  }

  const hour = dt.toFormat('hh');
  const minute = dt.toFormat('mm');
  const second = dt.toFormat('ss');
  const ampm = dt.hour >= 12 ? 'م' : 'ص';

  const dateStr = dt.toFormat('yyyy/MM/dd');
  const timeStr = `${hour}:${minute}:${second} ${ampm}`;
  const fullStr = `${dateStr} ${timeStr}`;

  return {
    dateStr,
    timeStr,
    fullStr,
    iso: dt.toISO()
  };
}
