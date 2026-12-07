import { useEffect } from "react";

/**
 * useKeyboardShortcutStack - Escape Key Priority Stack Manager (HSB-S17)
 * Ensures modal dialogs, flyouts, and mobile drawers are dismissed hierarchically
 * one by one (LIFO) rather than all simultaneously closing on a single Escape press.
 */

const escapeHandlersStack = [];
let isListenerAttached = false;

function handleGlobalKeyDown(event) {
  if (event.key === "Escape" || event.key === "Esc") {
    if (escapeHandlersStack.length > 0) {
      // Topmost active handler gets exclusive precedence
      const topHandler = escapeHandlersStack[escapeHandlersStack.length - 1];
      if (typeof topHandler === "function") {
        event.preventDefault();
        event.stopPropagation();
        topHandler(event);
      }
    }
  }
}

function ensureGlobalListener() {
  if (typeof window === "undefined") return;
  if (!isListenerAttached) {
    window.addEventListener("keydown", handleGlobalKeyDown, true); // Use capture phase
    isListenerAttached = true;
  }
}

/**
 * pushEscapeHandler - Pushes a dismiss callback to the priority stack
 * @param {Function} handler
 * @returns {Function} cleanup function to pop the handler
 */
export function pushEscapeHandler(handler) {
  if (typeof handler !== "function") return () => {};
  ensureGlobalListener();
  escapeHandlersStack.push(handler);

  return () => {
    const index = escapeHandlersStack.lastIndexOf(handler);
    if (index !== -1) {
      escapeHandlersStack.splice(index, 1);
    }
  };
}

/**
 * getEscapeStackDepth - Returns the current number of registered Escape handlers (for testing)
 * @returns {number}
 */
export function getEscapeStackDepth() {
  return escapeHandlersStack.length;
}

/**
 * useEscapeKey - React hook binding an Escape key dismiss handler to the priority stack
 * @param {Function} handler
 * @param {boolean} isEnabled
 */
export function useEscapeKey(handler, isEnabled = true) {
  useEffect(() => {
    if (!isEnabled || typeof handler !== "function") return;
    return pushEscapeHandler(handler);
  }, [handler, isEnabled]);
}

export default useEscapeKey;
