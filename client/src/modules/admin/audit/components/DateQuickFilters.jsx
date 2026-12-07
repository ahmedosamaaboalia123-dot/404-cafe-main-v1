import React from 'react';
import { Calendar } from 'lucide-react';
import './DateQuickFilters.css';

/**
 * Calculates Cairo local start/end boundaries formatted for datetime-local input (YYYY-MM-DDTHH:mm)
 */
function getCairoPresetRanges() {
  const now = new Date();

  // Helper to format Date to local YYYY-MM-DDTHH:mm
  const formatInputDateTime = (d) => {
    const pad = (n) => String(n).padStart(2, '0');
    const year = d.getFullYear();
    const month = pad(d.getMonth() + 1);
    const day = pad(d.getDate());
    const hours = pad(d.getHours());
    const minutes = pad(d.getMinutes());
    return `${year}-${month}-${day}T${hours}:${minutes}`;
  };

  // Today
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
  const todayRange = {
    key: 'today',
    label: 'اليوم',
    from: formatInputDateTime(todayStart),
    to: formatInputDateTime(now)
  };

  // Yesterday
  const yestStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0);
  const yestEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 59);
  const yesterdayRange = {
    key: 'yesterday',
    label: 'أمس',
    from: formatInputDateTime(yestStart),
    to: formatInputDateTime(yestEnd)
  };

  // Last 7 Days
  const last7Start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7, 0, 0, 0);
  const last7Range = {
    key: 'last7',
    label: 'آخر 7 أيام',
    from: formatInputDateTime(last7Start),
    to: formatInputDateTime(now)
  };

  // This Month
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
  const monthRange = {
    key: 'month',
    label: 'هذا الشهر',
    from: formatInputDateTime(monthStart),
    to: formatInputDateTime(now)
  };

  return [todayRange, yesterdayRange, last7Range, monthRange];
}

/**
 * AUD-U12: Quick Date Preset Filter Buttons
 * Sharp 0px ERP design with instant Cairo timezone calculation.
 */
export default function DateQuickFilters({ currentFrom, currentTo, onSelectRange }) {
  const presets = getCairoPresetRanges();

  return (
    <div className="date-quick-filters" role="group" aria-label="فلاتر التاريخ السريعة">
      <span className="date-quick-filters__label">
        <Calendar size={13} aria-hidden="true" />
        <span>نطاق سريع:</span>
      </span>
      <div className="date-quick-filters__buttons">
        {presets.map((preset) => {
          // Check if active based on prefix match or state
          const isActive =
            currentFrom && currentFrom.slice(0, 10) === preset.from.slice(0, 10) &&
            (!currentTo || currentTo.slice(0, 10) === preset.to.slice(0, 10));

          return (
            <button
              key={preset.key}
              type="button"
              className={`date-quick-btn ${isActive ? 'date-quick-btn--active' : ''}`}
              onClick={() => onSelectRange({ from: preset.from, to: preset.to })}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
