import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { reloadPersistedOperations, verifyPendingOperation } from "@/api/idempotency";
import { v1Client } from "@/api/v1Client";
import { useAuthStore } from "@/store/authStore";

export default function PendingOperationsPanel() {
  const employee = useAuthStore((s) => s.employee);
  const principal = employee?.id ?? employee?._id;
  const queryClient = useQueryClient();
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!principal) return null;
  const current = view?.principal === principal ? view : null;
  const load = () => setView({ principal, entries: reloadPersistedOperations(), message: "" });
  const check = async (entry) => {
    setBusy(true);
    try {
      const result = await verifyPendingOperation(v1Client, entry);
      const message = result.terminal
        ? result.classification === "CONFIRMED_COMPLETED"
          ? "تم تأكيد التنفيذ. راجع البيانات المحدثة قبل إنشاء عملية جديدة."
          : "تم تأكيد فشل العملية دون تنفيذها."
        : "النتيجة غير محسومة؛ لا تعِد تنفيذ العملية. راجع المسؤول.";
      if (result.terminal) await queryClient.invalidateQueries();
      setView({ principal, entries: reloadPersistedOperations(), message });
    } catch {
      setView({ principal, entries: reloadPersistedOperations(), message: "تعذر تأكيد العملية؛ تم الاحتفاظ بمفتاحها." });
    } finally { setBusy(false); }
  };
  return (
    <section dir="rtl" aria-label="العمليات المعلقة" style={{ padding: "8px 12px", overflowWrap: "anywhere" }}>
      <button type="button" onClick={load} disabled={busy} style={{ minHeight: 44 }}>مراجعة العمليات المعلقة</button>
      {current && <div>
        <p role="status">{current.message || (current.entries.length ? "تحقق من نتيجة العملية قبل إعادة تنفيذها." : "لا توجد عمليات معلقة.")}</p>
        {current.entries.map((entry) => <div key={entry.key} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <span>{entry.scope} — {new Date(entry.createdAt).toLocaleString("ar-EG")}</span>
          <button type="button" disabled={busy} onClick={() => check(entry)} style={{ minHeight: 44 }}>تحقق من الحالة</button>
        </div>)}
      </div>}
    </section>
  );
}
