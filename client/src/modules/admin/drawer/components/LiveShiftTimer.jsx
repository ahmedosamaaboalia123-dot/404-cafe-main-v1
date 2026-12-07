import React, { useState, useEffect } from 'react';
import { AlertTriangle, Clock } from 'lucide-react';

/**
 * LiveShiftTimer - DRW-U18 Live Elapsed Duration Clock & Visual Threshold Warnings
 * 
 * Thresholds:
 * - Green (0 - 8 hrs): Standard operational shift
 * - Amber (8 - 12 hrs): Shift hand-off approaching
 * - Pulsing Red (> 12 hrs): Exceeding operational safety threshold
 */
export default function LiveShiftTimer({ openedAt, closedAt, compact = true }) {
  const [elapsed, setElapsed] = useState({ hours: 0, minutes: 0, seconds: 0, formatted: '' });

  useEffect(() => {
    if (!openedAt) return;

    const tick = () => {
      const start = new Date(openedAt).getTime();
      const end = closedAt ? new Date(closedAt).getTime() : Date.now();
      const diffSec = Math.max(0, Math.floor((end - start) / 1000));

      const hours = Math.floor(diffSec / 3600);
      const minutes = Math.floor((diffSec % 3600) / 60);
      const seconds = diffSec % 60;

      setElapsed({
        hours,
        minutes,
        seconds,
        formatted: `${hours} س و ${minutes} د و ${seconds} ث`
      });
    };

    tick();
    if (closedAt) return;

    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [openedAt, closedAt]);

  if (!openedAt) return null;

  const { hours, formatted } = elapsed;

  // Determine stage and color theme
  let statusClass = 'timer-normal';
  let badgeStyle = {
    color: '#15803d',
    background: '#dcfce7',
    borderColor: '#86efac'
  };
  let alertText = null;

  if (hours >= 12) {
    statusClass = 'timer-critical timer-pulse';
    badgeStyle = {
      color: '#b91c1c',
      background: '#fee2e2',
      borderColor: '#fca5a5'
    };
    alertText = 'تنبيه أمان: الوردية تجاوزت 12 ساعة تشغيلية!';
  } else if (hours >= 8) {
    statusClass = 'timer-warning';
    badgeStyle = {
      color: '#b45309',
      background: '#fef3c7',
      borderColor: '#fcd34d'
    };
    alertText = 'اقتراب موعد التسليم (أكثر من 8 ساعات)';
  }

  return (
    <div
      className={`live-shift-timer ${statusClass}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        padding: compact ? '2px 8px' : '6px 12px',
        fontSize: compact ? '11px' : '12.5px',
        fontWeight: 700,
        borderRadius: 0,
        border: '1px solid',
        fontVariantNumeric: 'tabular-nums',
        ...badgeStyle
      }}
      title={alertText || 'المدة التشغيلية المستمرة للوردية'}
    >
      <Clock size={compact ? 12 : 14} />
      <span>المدة: {formatted || 'جاري الحساب...'}</span>
      {hours >= 12 && <AlertTriangle size={12} className="timer-alert-icon" />}
    </div>
  );
}
