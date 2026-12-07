import React, { memo } from "react";
import { Clock } from "lucide-react";
import useLiveClock from "../hooks/useLiveClock";

/**
 * LiveClockView - Pure Presenter Component (HSB-C19, HSB-C20)
 * Completely decoupled from side-effects, defensively guarded against null/undefined.
 * Displays Time, Weekday, and Date side-by-side horizontally.
 */
export function LiveClockView({ time = "--:--", weekday = "", date = "" }) {
  return (
    <div className="live-clock" aria-label="الساعة الحية" role="timer" dir="rtl">
      <Clock size={15} className="live-clock__icon" aria-hidden="true" />
      <div className="live-clock__text">
        <span className="live-clock__time tabular-nums">{time || "--:--"}</span>
        {(weekday || date) && (
          <span className="live-clock__date">
            <span className="live-clock__separator" aria-hidden="true">•</span>
            {weekday && <span className="live-clock__weekday">{weekday}</span>}
            {weekday && date && <span className="live-clock__separator" aria-hidden="true">•</span>}
            {date && <span className="live-clock__daydate">{date}</span>}
          </span>
        )}
      </div>
    </div>
  );
}

export function LiveClock() {
  const clockData = useLiveClock();
  return (
    <LiveClockView
      time={clockData?.time}
      weekday={clockData?.weekday}
      date={clockData?.date}
    />
  );
}

export default memo(LiveClock);
