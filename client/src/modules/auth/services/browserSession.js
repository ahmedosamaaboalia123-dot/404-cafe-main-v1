// Persist only a non-secret cookie selector. It cannot authenticate by itself.
export const BROWSER_SESSION_KEY = "cafe_browser_session_v1";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const sessionChanged = () => ({ normalizedApiError:true,status:409,code:"SESSION_CHANGED",retryable:false,message:"تغيرت الجلسة، سجل الدخول مرة أخرى" });
const unavailable = () => ({ normalizedApiError:true,status:409,code:"AUTH_STORAGE_UNAVAILABLE",retryable:false,message:"تعذر حفظ معرف الجلسة" });
export const browserHeaders = marker => ({ "X-Auth-Mode":"browser-v1","X-Auth-Session":marker });
export function createBrowserSession(storage = globalThis.localStorage) {
  const read = () => { try { const v=JSON.parse(storage?.getItem(BROWSER_SESSION_KEY)??"null"); return v && UUID.test(v.id) && ["active","pending","uncertain"].includes(v.status) ? v:null; } catch {return null;} };
  const write = v => { try {storage.setItem(BROWSER_SESSION_KEY,JSON.stringify(v));if(read()?.id!==v.id||read()?.status!==v.status)throw unavailable();}catch{throw unavailable();} };
  try { for(const k of ["access_token","refresh_token","auth_session"])storage?.removeItem(k); }catch{/* fail closed on writes */}
  const pendingKey=id=>"cafe_browser_refresh:"+id;
  const pending=id=>{try{return storage.getItem(pendingKey(id));}catch{throw unavailable();}};
  let bound=read()?.status==="active"?read().id:null, access=null;
  const matches=(id,status="active")=>!!id&&read()?.id===id&&read()?.status===status;
  return {
    marker:()=>bound,current:()=>matches(bound),matches,token:()=>matches(bound)?access:null,
    begin(){const id=globalThis.crypto?.randomUUID?.();if(!UUID.test(id??""))throw unavailable();const previous=read()?.id;access=null;bound=null;write({id,status:"pending"});if(previous)storage.removeItem(pendingKey(previous));return id;},
    commit(id,token){if(!matches(id,"pending")||typeof token!=="string"||!token)throw sessionChanged();write({id,status:"active"});bound=id;access=token;},
    beginRefresh(id){
      if(!matches(id)||bound!==id||pending(id))throw sessionChanged();
      const attempt=globalThis.crypto?.randomUUID?.();
      if(!UUID.test(attempt??""))throw unavailable();
      try{storage.setItem(pendingKey(id),attempt);if(pending(id)!==attempt)throw unavailable();}catch{throw unavailable();}
      return attempt;
    },
    ownsRefresh(id,attempt){return matches(id)&&bound===id&&pending(id)===attempt;},
    finishRefresh(id,attempt){if(pending(id)===attempt)storage.removeItem(pendingKey(id));},
    hasPendingRefresh(id){return Boolean(pending(id));},
    accept(id,token){if(bound!==id||!matches(id)||typeof token!=="string"||!token)throw sessionChanged();access=token;},
    invalidate(id=bound,{uncertain=false,localOnly=false}={}){if(bound!==id)return false;access=null;bound=null;if(!localOnly&&id&&matches(id)){if(uncertain)write({id,status:"uncertain"});else {storage.removeItem(BROWSER_SESSION_KEY);storage.removeItem(pendingKey(id));}}return true;},
    abandon(id){if(matches(id,"pending"))storage.removeItem(BROWSER_SESSION_KEY);}
  };
}
export const browserSession=createBrowserSession();
export async function withAuthLock(fn){
  const locks=globalThis.navigator?.locks;
  if(typeof locks?.request!=="function")return fn();
  let entered=false;
  try{return await locks.request("cafe_browser_auth_v1",()=>{entered=true;return fn();});}
  catch(error){if(entered)throw error;return fn();}
}
