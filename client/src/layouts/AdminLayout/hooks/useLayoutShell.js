import { useContext } from "react";
import { LayoutShellContext } from "../context/LayoutShellContext.jsx";

/**
 * useLayoutShell (HSB-S20)
 * Allows child views (Tables grid, POS, Kitchen KDS, Audit table) to query
 * shell dimensions and adapt layout columns dynamically when the sidebar collapses/expands.
 */
export function useLayoutShell() {
  const context = useContext(LayoutShellContext);
  if (!context) {
    throw new Error("useLayoutShell must be used within a LayoutShellContext.Provider");
  }
  return context;
}

export default useLayoutShell;
