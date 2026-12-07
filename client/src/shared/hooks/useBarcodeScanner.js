import { useEffect, useRef } from "react";

/**
 * useBarcodeScanner - Global keydown listener for rapid hardware barcode scans (<40ms interval).
 * Triggers onScan callback when Enter is encountered following a rapid stream of characters.
 */
export function useBarcodeScanner(onScan, options = {}) {
  const { maxInterval = 40, minLength = 3, enabled = true } = options;
  const bufferRef = useRef("");
  const lastTimeRef = useRef(0);

  useEffect(() => {
    if (!enabled || typeof onScan !== "function") return;

    const handleKeyDown = (e) => {
      // Ignore functional modifier keys
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      const now = performance.now();
      const interval = now - lastTimeRef.current;
      lastTimeRef.current = now;

      if (e.key === "Enter") {
        const barcode = bufferRef.current.trim();
        bufferRef.current = "";
        if (barcode.length >= minLength) {
          e.preventDefault();
          e.stopPropagation();
          onScan(barcode);
        }
        return;
      }

      // Scanner sends printable characters in quick succession
      if (e.key && e.key.length === 1) {
        if (interval > maxInterval) {
          // Exceeded scan interval -> treat as manual typing, reset buffer
          bufferRef.current = e.key;
        } else {
          bufferRef.current += e.key;
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onScan, maxInterval, minLength, enabled]);
}
