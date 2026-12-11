import { useEffect } from "react";
import { useAuthStore } from "@/store/authStore";
import { clearV1Session, refreshV1AccessTokenOnce } from "@/api/v1Client";
import { browserSession, BROWSER_SESSION_KEY } from "../services/browserSession";
import { authService } from "../services/authService";
import { toAuthSession } from "../adapters/auth.adapter";
export default function AuthBootstrap({children}){
 const setAuth=useAuthStore(state=>state.setAuth),setAuthChecking=useAuthStore(state=>state.setAuthChecking);
 useEffect(()=>{
  let cancelled=false;
  const marker=browserSession.marker();
  const same=()=>browserSession.marker()===marker&&browserSession.current();
  const changed=event=>{if((event.key===BROWSER_SESSION_KEY||event.key===null)&&browserSession.marker()&&!browserSession.current())clearV1Session(browserSession.marker(),{localOnly:true});};
  window.addEventListener("storage",changed);
  if(!marker||!same())setAuthChecking(false);
  else refreshV1AccessTokenOnce().then(async token=>{
    if(!same())return;
    const data=await authService.bootstrap();
    if(!cancelled&&same())setAuth(toAuthSession(data,token));
  }).catch(()=>{/* refresh owns session outcome */}).finally(()=>{if(!cancelled&&(!browserSession.marker()||same()))setAuthChecking(false);});
  return()=>{cancelled=true;window.removeEventListener("storage",changed);};
 },[setAuth,setAuthChecking]);
 return children;
}