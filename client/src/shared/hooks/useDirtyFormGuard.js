import { useEffect } from "react";

/**
 * INV-U25: Dirty form guard hook to protect against unsaved changes on page navigation
 */
export function useDirtyFormGuard(isDirty, message = "لديك تعديلات غير محفوظة في بيانات المادة، هل أنت متأكد من المغادرة وتجاهل التعديلات؟") {
  useEffect(() => {
    if (!isDirty) return;

    const handleBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = message;
      return message;
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isDirty, message]);
}

export default useDirtyFormGuard;
