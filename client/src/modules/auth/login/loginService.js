import { authApi } from "../api/auth.api";
import { buildLoginDevice } from "../services/deviceFingerprint";
import { browserSession, withAuthLock, sessionChanged } from "../services/browserSession";
import { clearV1Session } from "@/api/v1Client";
export const loginService={
 async login(credentials){
  clearV1Session(browserSession.marker(),{localOnly:true});
  const marker=browserSession.begin();
  try{return await withAuthLock(async()=>{
    if(!browserSession.matches(marker,"pending"))throw sessionChanged();
    const deviceIdentity=await buildLoginDevice();
    const data=await authApi.login({...credentials,...deviceIdentity},marker);
    if(!browserSession.matches(marker,"pending"))throw sessionChanged();
    if(data?.status==="DEVICE_APPROVAL_REQUIRED"){browserSession.abandon(marker);return data;}
    if(!data?.employee||!data?.auth?.accessToken||data.auth.refreshToken!==undefined)throw new Error("استجابة تسجيل الدخول غير مكتملة");
    browserSession.commit(marker,data.auth.accessToken);
    return {...data,browserMarker:marker};
  });}catch(error){browserSession.abandon(marker);throw error;}
 }
};