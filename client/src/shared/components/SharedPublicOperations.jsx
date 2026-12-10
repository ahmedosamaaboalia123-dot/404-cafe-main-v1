import {useState} from "react";
import {listPublicPendingOperations,verifySharedPublicOperation} from "@/api/idempotency";
export default function SharedPublicOperations({loadRemote,localFilter,inspect,acknowledge,onChanged}) {
  const [entries,setEntries]=useState(null);
  const [busy,setBusy]=useState(false);
  const [verified,setVerified]=useState(null);
  const [message,setMessage]=useState("");
  const load=async()=>{
    setBusy(true);
    try {
      const filter=await localFilter();
      const local=listPublicPendingOperations((scope,intent)=>filter(intent,scope));
      const remote=await loadRemote();
      if (!Array.isArray(remote?.entries)) throw new Error("invalid list");
      const all=new Map([...local,...remote.entries].map(x=>[x.scope+":"+x.key,x]));
      setEntries([...all.values()]);setMessage("");setVerified(null);
    } catch {setMessage("تعذر جلب العمليات المعلقة؛ لا تكرر عملية غير مؤكدة.");}
    finally {setBusy(false);}
  };
  const check=async(entry,confirm=false)=>{
    setBusy(true);
    try {
      const filter=await localFilter();
      const result=await verifySharedPublicOperation(entry,inspect,acknowledge,intent=>filter(intent,entry.scope),confirm);
      setVerified(result.terminal&&!result.cleared?entry.key:null);
      if(result.cleared){setEntries(old=>old.filter(x=>x.key!==entry.key));await onChanged?.();}
      setMessage(result.cleared?"تم تأكيد النتيجة وتحرير الحجز.":result.terminal?(result.status==="COMPLETED"?"تم تنفيذ العملية. راجع البيانات ثم أكد النتيجة.":"ثبت عدم التنفيذ. أكد النتيجة لتحرير الحجز."):"النتيجة غير محسومة؛ لا تعِد التنفيذ.");
    }catch{setMessage("تعذر تأكيد النتيجة؛ الحجز محفوظ.");}
    finally{setBusy(false);}
  };
  return <section dir="rtl" aria-label="استعادة العمليات" style={{padding:8}}>
    <button type="button" disabled={busy} onClick={load}>عرض العمليات المعلقة من جميع الأجهزة</button>
    {message&&<p role="status">{message}</p>}
    {entries&&entries.length===0&&<p>لا توجد عمليات معلقة.</p>}
    {entries?.map(entry=><div key={entry.scope+":"+entry.key}><span>{entry.scope}</span>{" "}
      <button type="button" disabled={busy} onClick={()=>check(entry)}>تحقق من الحالة</button>
      {verified===entry.key&&<button type="button" disabled={busy} onClick={()=>check(entry,true)}>تأكيد النتيجة وتحرير الحجز</button>}
    </div>)}
  </section>;
}
