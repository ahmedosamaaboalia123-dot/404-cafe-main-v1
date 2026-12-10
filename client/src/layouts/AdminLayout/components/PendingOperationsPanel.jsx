import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { reloadPersistedOperations, listSharedAdminOperations, verifySharedAdminOperation } from "@/api/idempotency";
import { v1Client } from "@/api/v1Client";
import { useAuthStore } from "@/store/authStore";
export default function PendingOperationsPanel() {
  const employee = useAuthStore(s => s.employee);
  const principal = employee?.id ?? employee?._id;
  const queryClient = useQueryClient();
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!principal) return null;
  const current = view?.principal === principal ? view : null;
  const load = async () => {
    setBusy(true);
    try { setView({principal, entries:await listSharedAdminOperations(v1Client)}); }
    catch { setView({principal, entries:reloadPersistedOperations(), message:"تعذر جلب عمليات الأجهزة الأخرى؛ البيانات المحلية فقط."}); }
    finally {setBusy(false);}
  };
  const check = async (entry, acknowledge = false) => {
    setBusy(true);
    try {
      const result = await verifySharedAdminOperation(v1Client, entry, acknowledge);
      if (result.terminal) await queryClient.invalidateQueries();
      setView({principal, entries:result.cleared ? await listSharedAdminOperations(v1Client) : current.entries,
        verified:result.terminal && !result.cleared ? entry.key : null,
        message:result.cleared ? "تم تأكيد النتيجة وتحرير الحجز." : result.terminal ? "تم التحقق من النتيجة. راجع البيانات ثم أكد الاستلام." : "النتيجة غير محسومة؛ لا تعِد التنفيذ."});
    } catch {setView({...current, principal, message:"تعذر تأكيد العملية؛ الحجز محفوظ."});}
    finally {setBusy(false);}
  };
  return <section dir="rtl" aria-label="العمليات المعلقة" style={{padding:"8px 12px",overflowWrap:"anywhere"}}>
    <button type="button" onClick={load} disabled={busy}>مراجعة العمليات المعلقة</button>
    {current && <div><p role="status">{current.message || (current.entries.length ? "تحقق من النتيجة قبل إعادة التنفيذ." : "لا توجد عمليات معلقة.")}</p>
      {current.entries.map(entry => <div key={entry.scope+":"+entry.key}><span>{entry.scope} — {new Date(entry.createdAt).toLocaleString("ar-EG")}</span>
        <button type="button" disabled={busy} onClick={()=>check(entry)}>تحقق من الحالة</button>
        {current.verified === entry.key && <button type="button" disabled={busy} onClick={()=>check(entry,true)}>تأكيد النتيجة وتحرير الحجز</button>}
      </div>)}</div>}
  </section>;
}
