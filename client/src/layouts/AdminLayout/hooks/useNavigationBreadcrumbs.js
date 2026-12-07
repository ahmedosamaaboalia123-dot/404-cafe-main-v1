import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { resolveHeaderTitle } from "../components/Header/headerTitles.js";

const DEFAULT_RING_BUFFER_LIMIT = 10;

/**
 * useNavigationBreadcrumbs - In-Memory Navigation Audit Trail (HSB-S08)
 * Stores the last 10 visited routes in a FIFO ring buffer for operational audit tracing.
 * Captures route path, screen title, and precise timestamp.
 */
export function useNavigationBreadcrumbs(limit = DEFAULT_RING_BUFFER_LIMIT) {
  const { pathname } = useLocation();
  const trailRef = useRef([]);

  useEffect(() => {
    if (!pathname) return;

    const title = resolveHeaderTitle(pathname) || pathname;
    const now = new Date();

    const entry = {
      path: pathname,
      title,
      timestamp: now.toISOString(),
      occurredAt: now.getTime()
    };

    const currentTrail = trailRef.current;
    const lastEntry = currentTrail[currentTrail.length - 1];

    // Avoid duplicate push if user remains on the same pathname
    if (lastEntry && lastEntry.path === pathname) {
      return;
    }

    currentTrail.push(entry);

    // Maintain FIFO maximum capacity
    if (currentTrail.length > limit) {
      currentTrail.splice(0, currentTrail.length - limit);
    }
  }, [pathname, limit]);

  return trailRef.current;
}

export default useNavigationBreadcrumbs;
