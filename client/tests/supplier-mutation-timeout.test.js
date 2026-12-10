import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { mockServer } from "@/test/server";
import { suppliersApi } from "@/modules/admin/suppliers/api/suppliers.api";
import { setOperationPrincipal, clearAllOperations } from "@/api/idempotency";
import { useAuthStore } from "@/store/authStore";
describe("supplier mutation deadlines", () => {
  it("accepts delayed writes with durable keys and server acknowledgement", async () => {
    useAuthStore.getState().setAuth({employee:{id:"supplier-test"}});
    setOperationPrincipal("supplier-test"); clearAllOperations();
    const received = [], acknowledged = [];
    mockServer.use(http.post("*/api/v1/operations/acknowledge",async ({request})=>{
      const {scope,key}=await request.json(); acknowledged.push(key);
      return HttpResponse.json({ok:true,data:{scope,key,status:"COMPLETED"}});
    }), http.all("*/api/v1/*",async ({request})=>{
      received.push({method:request.method,key:request.headers.get("Idempotency-Key"),body:await request.json()});
      await delay(10500);
      return HttpResponse.json({ok:true,data:{saved:true}});
    }));
    try {
      const body={amount:"25",expectedAccountVersion:0};
      const results=await Promise.all([suppliersApi.create(body), suppliersApi.update("s1",body,"update"), suppliersApi.deleteSupplier("s1",body), suppliersApi.createEntry("s1",{...body,kind:"DEBT"}), suppliersApi.createEntry("s2",{...body,kind:"RECEIVABLE"}), suppliersApi.updateEntry("e1",body), suppliersApi.deleteEntry("e1",body)]);
      expect(results).toEqual(Array.from({length:7},()=>({saved:true})));
      expect(received.every(x=>x.key && x.body.amount==="25")).toBe(true);
      expect(new Set(received.map(x=>x.key)).size).toBe(7);
      expect(acknowledged.sort()).toEqual(received.filter(x=>x.key!=="update").map(x=>x.key).sort());
      expect(received.filter(x=>x.method==="DELETE")).toHaveLength(2);
    } finally {clearAllOperations();useAuthStore.getState().clearAuth();}
  }, 30000);
});
