import { installMockWebLocks } from "./helpers/webLocks.js";
import { beforeEach as beforeLockTest, afterEach as afterLockTest } from "vitest";
let restoreWebLocks;
beforeLockTest(()=>{restoreWebLocks=installMockWebLocks();});
afterLockTest(()=>restoreWebLocks?.());
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {wireProtectedTransport,resolveProtectedCommand} from "@/api/protectedTransport";
import {setOperationPrincipal,clearAllOperations,getPendingOperations,versionedOperationKey,verifySharedAdminOperation,listSharedAdminOperations,checkoutRecoveryCode,importCheckoutRecoveryCode,runPublicTrackedOperation} from "@/api/idempotency";
beforeEach(()=>{setOperationPrincipal("shared-transport-test");clearAllOperations();});
afterEach(()=>{clearAllOperations();setOperationPrincipal("anonymous");});
function transport(adapter,acknowledge) {
  const client={defaults:{adapter},post:vi.fn(acknowledge ?? (async (_url,{scope,key})=>({ok:true,data:{scope,key,status:"COMPLETED"}})))};
  const config=wireProtectedTransport({method:"post",url:"/orders/order1/payments",headers:{},data:{amount:"10",expectedVersion:1}}, {client,axiosModule:{getAdapter:()=>adapter}});
  return {client,config,send:()=>config.adapter(config)};
}
describe("G03 shared transport",()=>{
  it("recognizes legacy and canonical paths without classifying reads or arbitrary hosts as commands",()=>{
    expect(resolveProtectedCommand("post","/v1/orders/order1/payments")?.scope).toBe("payments.collect");
    expect(resolveProtectedCommand("post","/api/v1/orders/order1/payments")?.scope).toBe("payments.collect");
    expect(resolveProtectedCommand("get","/orders/order1/payments")).toBeNull();
    expect(resolveProtectedCommand("post","https://example.org/orders/order1/payments")).toBeNull();
  });
  it("creates a deterministic versioned key independent of property ordering",async()=>{
    const first=await versionedOperationKey("payments.collect","order1",{amount:"10",expectedVersion:1});
    expect(first).toBe(await versionedOperationKey("payments.collect","order1",{expectedVersion:1,amount:"10"}));
    expect(first).not.toBe(await versionedOperationKey("payments.collect","order1",{expectedVersion:2,amount:"10"}));
    expect(await versionedOperationKey("payments.collect","order1",{amount:"10"})).toBeNull();
  });
  it("persists identity before sending and acknowledges exact server result",async()=>{
    const adapter=vi.fn(async config=>{
      expect(getPendingOperations()[0].key).toBe(config.headers["Idempotency-Key"]);
      expect(config.headers["X-Operation-Intent-Mode"]).toBe("shared-v1");
      return {data:JSON.stringify({ok:true,data:{id:"payment1"}})};
    });
    const {send,client}=transport(adapter);
    await send();
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(client.post).toHaveBeenCalledWith("/operations/acknowledge",{scope:"payments.collect",key:expect.any(String)},expect.any(Object));
    expect(getPendingOperations()).toHaveLength(0);
  });
  it("retains an ambiguous committed response and blocks the next dispatch if acknowledgement fails",async()=>{
    const adapter=vi.fn(async()=>({data:{ok:true,data:{id:"payment1"}}}));
    const {send}=transport(adapter,async()=>{throw new Error("lost acknowledgement")});
    await expect(send()).rejects.toMatchObject({unknownOutcome:true});
    await expect(send()).rejects.toMatchObject({unknownOutcome:true});
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(getPendingOperations()).toHaveLength(1);
  });
  it("recognizes a shared slot conflict even when Axios returns raw JSON error data",async()=>{
    const adapter=vi.fn(async()=>{throw {response:{status:409,data:JSON.stringify({ok:false,error:{code:"OPERATION_SLOT_OCCUPIED"}})}}});
    const {send,client}=transport(adapter);
    await expect(send()).rejects.toMatchObject({code:"OPERATION_SLOT_OCCUPIED"});
    expect(client.post).not.toHaveBeenCalled();
    expect(getPendingOperations()).toHaveLength(0);
  });
  it("recovers a remote-only intent and acknowledges only after explicit terminal confirmation",async()=>{
    const entry={scope:"payments.collect",key:"remote-device-key",status:"COMPLETED"};
    const client={get:vi.fn(async url=>url==="/operations/pending"?{ok:true,data:{entries:[entry]}}:{ok:true,data:{...entry,classification:"CONFIRMED_COMPLETED"}}),post:vi.fn(async()=>({ok:true,data:entry}))};
    expect(await listSharedAdminOperations(client)).toEqual([entry]);
    expect(await verifySharedAdminOperation(client,entry)).toMatchObject({terminal:true,cleared:false});
    expect(client.post).not.toHaveBeenCalled();
    expect(await verifySharedAdminOperation(client,entry,true)).toMatchObject({cleared:true});
    expect(client.post).toHaveBeenCalledWith("/operations/acknowledge",{scope:entry.scope,key:entry.key});
  });
});

it("imports a possession recovery code without allowing a second checkout or overwriting it",async()=>{
  const slot="caffee_404_public_op:"+encodeURIComponent(JSON.stringify(["public-orders.create","checkout"]));
  localStorage.removeItem(slot);
  try {
    const key="00000000-0000-4000-8000-000000000001";
    await importCheckoutRecoveryCode(key);
    expect(checkoutRecoveryCode()).toBe(key);
    await expect(importCheckoutRecoveryCode("00000000-0000-4000-8000-000000000002")).rejects.toMatchObject({unknownOutcome:true});
    const send=vi.fn();
    await expect(runPublicTrackedOperation("public-orders.create","checkout",send)).rejects.toMatchObject({unknownOutcome:true});
    expect(send).not.toHaveBeenCalled();
  }finally{localStorage.removeItem(slot);}
});

it("does not dispatch anonymous checkout without an atomic browser lock",async()=>{
  const previous=Object.getOwnPropertyDescriptor(navigator,"locks");
  Object.defineProperty(navigator,"locks",{configurable:true,value:undefined});
  const send=vi.fn();
  try {
    await expect(runPublicTrackedOperation("public-orders.create","checkout",send)).rejects.toMatchObject({code:"OPERATION_STORAGE_UNAVAILABLE"});
    expect(send).not.toHaveBeenCalled();
  } finally {Object.defineProperty(navigator,"locks",previous);}
});

it("G06: protects multipart media uploads and retains the intent when acknowledgement is lost", async () => {
  expect(resolveProtectedCommand("post", "/media/uploads")?.scope).toBe("media.upload");
  const binary = { size: 4, arrayBuffer: async () => new Uint8Array([255,216,255,1]).buffer };
  const form = { get: name => name === "image" ? binary : null };
  const adapter = vi.fn(async cfg => {
    expect(cfg.data).toBe(form);
    expect(cfg.headers["Idempotency-Key"]).toBe(getPendingOperations()[0].key);
    return { data: { ok: true, data: { asset: { id: "asset1" } } } };
  });
  const client = { defaults: { adapter }, post: vi.fn(async () => { throw new Error("lost acknowledgement"); }) };
  const config = wireProtectedTransport({ method: "post", url: "/media/uploads", headers: {}, data: form }, { client, axiosModule: { getAdapter: () => adapter } });
  await expect(config.adapter(config)).rejects.toMatchObject({ unknownOutcome: true });
  const pending = getPendingOperations()[0];
  expect(pending.scope).toBe("media.upload");
  await expect(config.adapter(config)).rejects.toMatchObject({ unknownOutcome: true });
  expect(adapter).toHaveBeenCalledTimes(1);
  expect(getPendingOperations()[0].key).toBe(pending.key);
});
