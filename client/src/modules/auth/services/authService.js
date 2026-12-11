import { authApi } from "../api/auth.api";
import { browserSession, withAuthLock } from "./browserSession";
import { clearV1Session } from "@/api/v1Client";
let isTerminatingSession=false;
export const authService={
 bootstrap:authApi.bootstrap,logout:authApi.logout,isTerminating:()=>isTerminatingSession,
 terminateSession:async()=>{
  const marker=browserSession.marker();
  if(!marker)return;
  isTerminatingSession=true;
  clearV1Session(marker);
  try{await withAuthLock(()=>authApi.logout(marker));}finally{isTerminatingSession=false;}
 }
};
export default authService;