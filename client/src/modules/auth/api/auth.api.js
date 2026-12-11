import { unwrapData } from "@/api/envelope";
import { v1Client } from "@/api/v1Client";
import { browserHeaders } from "../services/browserSession";
export const AUTH_ENDPOINTS=Object.freeze({login:"/auth/login",logout:"/auth/logout",bootstrap:"/admin/bootstrap"});
export const authApi={
  async login(payload,marker){return unwrapData(await v1Client.post(AUTH_ENDPOINTS.login,payload,{skipAdminAuth:true,withCredentials:true,headers:browserHeaders(marker)}));},
  async bootstrap(){return unwrapData(await v1Client.get(AUTH_ENDPOINTS.bootstrap,{noAuthRefresh:true}));},
  async logout(marker,allSessions=false){return unwrapData(await v1Client.post(AUTH_ENDPOINTS.logout,{allSessions},{skipAdminAuth:true,withCredentials:true,headers:browserHeaders(marker)}));}
};