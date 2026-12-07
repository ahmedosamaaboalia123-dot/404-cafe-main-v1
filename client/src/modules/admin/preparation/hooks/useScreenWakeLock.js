import { useEffect, useRef, useState } from "react";

/**
 * PRP-S08: Screen WakeLock API Hook for KDS Tablet & Kiosk Displays
 * Keeps screen awake during business hours and re-acquires lock upon tab re-activation.
 */
export function useScreenWakeLock() {
  const [isLocked, setIsLocked] = useState(false);
  const wakeLockRef = useRef(null);

  const requestLock = async () => {
    if (typeof navigator !== "undefined" && "wakeLock" in navigator) {
      try {
        wakeLockRef.current = await navigator.wakeLock.request("screen");
        setIsLocked(true);
        wakeLockRef.current.addEventListener("release", () => {
          setIsLocked(false);
        });
      } catch {
        setIsLocked(false);
      }
    }
  };

  const releaseLock = async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
      } catch {
        // Ignore
      }
      wakeLockRef.current = null;
      setIsLocked(false);
    }
  };

  useEffect(() => {
    requestLock();

    // Re-acquire lock if user switches back to this tab
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        requestLock();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      releaseLock();
    };
  }, []);

  return { isLocked, requestLock, releaseLock };
}
