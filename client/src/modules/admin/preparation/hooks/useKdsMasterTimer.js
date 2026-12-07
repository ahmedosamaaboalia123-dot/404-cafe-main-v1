import { useEffect, useState } from "react";

/**
 * PRP-S19: Single Master Timer Hook for KDS Screen
 * Runs a single global interval to update elapsed time calculations across all order cards,
 * preventing timer proliferation and memory leaks over 18+ hours of continuous operation.
 */
export function useKdsMasterTimer(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timerId = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);

    return () => {
      clearInterval(timerId);
    };
  }, [intervalMs]);

  const getElapsedTime = (isoString) => {
    if (!isoString) return { minutes: 0, seconds: 0, formatted: "00:00", isUrgent: false };
    const diffMs = Math.max(0, now - new Date(isoString).getTime());
    const totalSeconds = Math.floor(diffMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const formatted = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    // Flag as urgent if order has been waiting > 15 minutes
    const isUrgent = minutes >= 15;
    return { minutes, seconds, formatted, isUrgent };
  };

  return { now, getElapsedTime };
}
