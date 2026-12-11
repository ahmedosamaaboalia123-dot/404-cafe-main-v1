import { afterEach, describe, expect, it, vi } from "vitest";
import { createV1Client, resolveV1BaseUrl } from "@/api/v1Client";
import { createBrowserSession, BROWSER_SESSION_KEY } from "@/modules/auth/services/browserSession";
import { beginOperation, clearAllOperations, getOperationKey } from "@/api/idempotency";

afterEach(clearAllOperations);

function memoryStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
}

function fakeAxios(refreshResponse) {
  const handlers = { request: null, success: null, failure: null };
  const client = vi.fn(async (config) => config);
  client.interceptors = {
    request: { use: (handler) => { handlers.request = handler; } },
    response: { use: (success, failure) => { handlers.success = success; handlers.failure = failure; } },
  };
  return {
    handlers,
    module: { create: vi.fn(() => client), post: vi.fn(() => Promise.resolve(refreshResponse)) },
  };
}

describe("v1 client", () => {
  it("releases only the rejected attempt for OPERATION_PREVIOUSLY_FAILED", async () => {
    const fake = fakeAxios();
    createV1Client({ storage: memoryStorage(), authStore: null, axiosModule: fake.module });
    const key = beginOperation("supplier:delete");
    const other = beginOperation("supplier:create");
    await expect(fake.handlers.failure({
      response: { status: 409, data: { ok: false, error: { code: "OPERATION_PREVIOUSLY_FAILED" } } },
      config: { method: "DELETE", url: "/suppliers/s1", headers: { "Idempotency-Key": key } },
    })).rejects.toMatchObject({ code: "OPERATION_PREVIOUSLY_FAILED" });
    expect(getOperationKey("supplier:delete")).toBeNull();
    expect(beginOperation("supplier:delete")).not.toBe(key);
    expect(getOperationKey("supplier:create")).toBe(other);
    expect(fake.module.create.mock.results[0].value).not.toHaveBeenCalled();
  });

  it("preserves the idempotency key on 409 DUPLICATE_VALUE instead of releasing it", async () => {
    const fake = fakeAxios();
    createV1Client({ storage: memoryStorage(), authStore: null, axiosModule: fake.module });
    const key = beginOperation("supplier:create");
    await expect(fake.handlers.failure({
      response: { status: 409, data: { ok: false, error: { code: "DUPLICATE_VALUE" } } },
      config: { method: "POST", url: "/suppliers", headers: { "Idempotency-Key": key } },
    })).rejects.toMatchObject({ code: "DUPLICATE_VALUE" });
    expect(getOperationKey("supplier:create")).toBe(key);
  });

  it.each([
    { code: "ECONNABORTED" },
    {},
    { response: { status: 409, data: { error: { code: "OPERATION_IN_PROGRESS" } } } },
    { response: { status: 500, data: { error: { code: "INTERNAL_ERROR" } } } },
  ])("preserves the key when completion is uncertain: %j", async (failure) => {
    const fake = fakeAxios();
    createV1Client({ storage: memoryStorage(), authStore: null, axiosModule: fake.module });
    const key = beginOperation("supplier:entry");
    await expect(fake.handlers.failure({ ...failure, config: {
      url: "/suppliers/s1/account-entries", headers: { "Idempotency-Key": key },
    } })).rejects.toBeTruthy();
    expect(beginOperation("supplier:entry")).toBe(key);
  });

  it("normalizes supported base URL forms", () => {
    expect(resolveV1BaseUrl("/api")).toBe("/api/v1");
    expect(resolveV1BaseUrl("http://localhost:5000/api/")).toBe("http://localhost:5000/api/v1");
    expect(resolveV1BaseUrl("http://localhost:5000/api/v1")).toBe("http://localhost:5000/api/v1");
    expect(resolveV1BaseUrl("http://localhost:5000")).toBe("http://localhost:5000/api/v1");
  });


  function activeSession(storage=memoryStorage(), token="old-access") {
    const session=createBrowserSession(storage);
    const marker=session.begin(); session.commit(marker,token);
    return {storage,session,marker};
  }
  const ok = token => ({data:{ok:true,data:{accessToken:token,employee:{id:"e1"}},meta:{}}});

  it("attaches only an in-memory access token and purges legacy credentials", () => {
    const fake=fakeAxios(), {storage,session}=activeSession(memoryStorage({access_token:"legacy",refresh_token:"legacy-refresh"}),"token");
    createV1Client({baseURL:"/api/v1",storage,session,authStore:null,axiosModule:fake.module});
    const config=fake.handlers.request({headers:{}});
    expect(config.headers.Authorization).toBe("Bearer token");
    expect(config.headers["X-Request-Id"]).toBeTruthy();
    expect(storage.getItem("access_token")).toBeNull();
    expect(storage.getItem("refresh_token")).toBeNull();
    expect(storage.getItem(BROWSER_SESSION_KEY)).not.toContain("token");
    expect(createBrowserSession(storage).token()).toBeNull();
  });

  it("clears only the matching session on definitive refresh rejection", async () => {
    const fake=fakeAxios(), {storage,session}=activeSession();
    fake.module.post=vi.fn(async()=>{throw {response:{status:401,data:{error:{code:"INVALID_REFRESH_TOKEN"}}}};});
    const cleared=vi.fn();
    createV1Client({baseURL:"/api/v1",storage,session,authStore:{getState:()=>({clearAuth:cleared})},axiosModule:fake.module});
    await expect(fake.handlers.failure({response:{status:401,data:{}},config:fake.handlers.request({url:"/admin/bootstrap",headers:{}})})).rejects.toBeTruthy();
    expect(storage.getItem(BROWSER_SESSION_KEY)).toBeNull();
    expect(cleared).toHaveBeenCalled();
  });

  it("does not retry refresh after an ambiguous network failure, even after reload",async()=>{
    const fake=fakeAxios(),{storage,session}=activeSession();
    fake.module.post=vi.fn(async()=>{throw new Error("response lost");});
    const api=createV1Client({storage,session,authStore:null,axiosModule:fake.module});
    await expect(api.refreshAccessTokenOnce()).rejects.toBeTruthy();
    await expect(api.refreshAccessTokenOnce()).rejects.toBeTruthy();
    const reload=createV1Client({storage,session:createBrowserSession(storage),authStore:null,axiosModule:fake.module});
    await expect(reload.refreshAccessTokenOnce()).rejects.toBeTruthy();
    expect(fake.module.post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(storage.getItem(BROWSER_SESSION_KEY)).status).toBe("uncertain");
  });

  it("shares one refresh and uses a cookie without storing the returned access token",async()=>{
    const fake=fakeAxios(ok("new-access")),{storage,session,marker}=activeSession();
    const onAccessToken=vi.fn();
    const api=createV1Client({baseURL:"/api/v1",storage,session,authStore:null,axiosModule:fake.module,onAccessToken});
    expect(await Promise.all([api.refreshAccessTokenOnce(),api.refreshAccessTokenOnce()])).toEqual(["new-access","new-access"]);
    expect(fake.module.post).toHaveBeenCalledExactlyOnceWith("/api/v1/auth/refresh",{},expect.objectContaining({withCredentials:true,headers:{"X-Auth-Mode":"browser-v1","X-Auth-Session":marker}}));
    expect(session.token()).toBe("new-access");
    expect(storage.getItem("access_token")).toBeNull();
    expect(storage.getItem("refresh_token")).toBeNull();
    expect(onAccessToken).toHaveBeenCalledWith("new-access");
  });

  it.each(["resolve","reject"])("ignores a late old-account refresh: %s",async outcome=>{
    const fake=fakeAxios(),{storage,session}=activeSession();
    let settle,entered;
    const ready=new Promise(r=>{entered=r;});
    fake.module.post=vi.fn(()=>{entered();return new Promise((resolve,reject)=>{settle=outcome==="resolve"?()=>resolve(ok("old-response")):()=>reject({response:{status:401}});});});
    const onAccessToken=vi.fn(),onSessionCleared=vi.fn();
    const api=createV1Client({storage,session,authStore:null,axiosModule:fake.module,onAccessToken,onSessionCleared});
    const old=api.refreshAccessTokenOnce();const observed=old.catch(e=>e);
    await ready;
    const marker=session.begin();session.commit(marker,"account-B");
    settle();
    expect(await observed).toMatchObject({code:"SESSION_CHANGED"});
    expect(session.token()).toBe("account-B");
    expect(onAccessToken).not.toHaveBeenCalled();expect(onSessionCleared).not.toHaveBeenCalled();
  });

  it("does not resend a persisted in-flight refresh after a browser crash",async()=>{
    const {storage,session,marker}=activeSession();session.beginRefresh(marker);
    const fake=fakeAxios(ok("should-not-send"));
    const reload=createV1Client({storage,session:createBrowserSession(storage),authStore:null,axiosModule:fake.module});
    await expect(reload.refreshAccessTokenOnce()).rejects.toMatchObject({code:"SESSION_CHANGED"});
    expect(fake.module.post).not.toHaveBeenCalled();
  });

  it("without Web Locks handles a competing refresh once, never resends a rotated token",async()=>{
    const descriptor=Object.getOwnPropertyDescriptor(navigator,"locks");
    Object.defineProperty(navigator,"locks",{configurable:true,value:undefined});
    try{
      const fake=fakeAxios(),{storage,session}=activeSession();
      fake.module.post=vi.fn(async()=>{throw {response:{status:409,data:{error:{code:"REFRESH_IN_PROGRESS"}}}};});
      const api=createV1Client({storage,session,authStore:null,axiosModule:fake.module});
      await expect(api.refreshAccessTokenOnce()).rejects.toBeTruthy();
      await expect(api.refreshAccessTokenOnce()).rejects.toBeTruthy();
      expect(fake.module.post).toHaveBeenCalledTimes(1);
    }finally{if(descriptor)Object.defineProperty(navigator,"locks",descriptor);else delete navigator.locks;}
  });

  it("falls back when Web Locks is exposed but denied before callback",async()=>{
    const descriptor=Object.getOwnPropertyDescriptor(navigator,"locks");
    Object.defineProperty(navigator,"locks",{configurable:true,value:{request:async()=>{throw new Error("denied");}}});
    try{
      const fake=fakeAxios(ok("fresh")),{storage,session}=activeSession();
      const api=createV1Client({storage,session,authStore:null,axiosModule:fake.module});
      await expect(api.refreshAccessTokenOnce()).resolves.toBe("fresh");
      expect(fake.module.post).toHaveBeenCalledTimes(1);
    }finally{if(descriptor)Object.defineProperty(navigator,"locks",descriptor);else delete navigator.locks;}
  });

  it("keeps public skipAdminAuth on retry and never attaches employee credentials",async()=>{
    const fake=fakeAxios(),{storage,session}=activeSession();
    createV1Client({storage,session,authStore:null,axiosModule:fake.module});
    const config=fake.handlers.request({url:"/realtime/sync",method:"get",skipAdminAuth:true,headers:{Authorization:"Bearer old"}});
    expect(config.headers.Authorization).toBeUndefined();
    const replay=fake.handlers.request({...config,headers:{Authorization:"Bearer old"}});
    expect(replay.skipAdminAuth).toBe(true);expect(replay.headers.Authorization).toBeUndefined();
    await expect(fake.handlers.failure({config:replay,response:{status:401,data:{}}})).rejects.toBeTruthy();
    expect(fake.module.post).not.toHaveBeenCalled();expect(session.token()).toBe("old-access");
  });

  it("blocks private results and retries from a different account generation",async()=>{
    const fake=fakeAxios(),{storage,session}=activeSession();
    createV1Client({storage,session,authStore:null,axiosModule:fake.module});
    const req=fake.handlers.request({method:"get",url:"/admin/bootstrap",headers:{}});
    const marker=session.begin();session.commit(marker,"new-account");
    await expect(fake.handlers.success({config:req,data:{ok:true,data:{private:true}}})).rejects.toMatchObject({code:"SESSION_CHANGED"});
    await expect(fake.handlers.failure({config:req,response:{status:401}})).rejects.toMatchObject({code:"SESSION_CHANGED"});
    expect(()=>fake.handlers.request(req)).toThrow();
    expect(fake.module.post).not.toHaveBeenCalled();expect(session.token()).toBe("new-account");
  });
});
