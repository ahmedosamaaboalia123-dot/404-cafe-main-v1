import express from 'express';
import request from 'supertest';
import { describe,expect,it,vi } from 'vitest';
import { loadEnv,parseTrustedProxies } from '../src/config/env.js';
import { createDurableRateLimiter,rateBucketId,RATE_POLICIES,RATE_BUCKETS_PER_SCOPE } from '../src/platform/http/durable-rate-limit.js';
import { lockDevicePolicy } from '../src/modules/employees/device-policy.js';

describe('G10 proxy and durable rate policy',()=>{
  it.each(['true','1','*','0.0.0.0/0','::/0','127.0.0.1/33','localhost','loopback','10.0.0.1/abc'])('rejects unsafe proxy value %s',value=>{
    expect(()=>parseTrustedProxies(value)).toThrow('HTTP_TRUSTED_PROXIES');
  });
  it('trusts nothing by default and accepts explicit IPs and CIDRs',()=>{
    expect(loadEnv({MONGODB_URI:'mongodb://localhost/test'}).http.trustedProxies).toEqual([]);
    expect(parseTrustedProxies('10.0.0.1,192.168.0.0/24,::1')).toEqual(['10.0.0.1','192.168.0.0/24','::1']);
  });
  it('ignores forwarded addresses from untrusted peers and walks only configured hops',async()=>{
    const app=express();app.set('trust proxy',false);app.get('/',(req,res)=>res.json({ip:req.ip}));
    const first=await request(app).get('/').set('X-Forwarded-For','198.51.100.2').expect(200);
    expect(first.body.ip).not.toBe('198.51.100.2');
    app.set('trust proxy',parseTrustedProxies('127.0.0.1,::1'));
    const trusted=await request(app).get('/').set('X-Forwarded-For','198.51.100.2, 203.0.113.4').expect(200);
    expect(trusted.body.ip).toBe('203.0.113.4');
  });
  it('uses a hard-bounded keyspace with no raw identity in bucket IDs',()=>{
    const ids=new Set(Array.from({length:30000},(_,i)=>rateBucketId('public-lookup','phone-'+i)));
    expect(ids.size).toBeLessThanOrEqual(RATE_BUCKETS_PER_SCOPE);
    expect([...ids].every(id=>/^public-lookup:\d+$/.test(id))).toBe(true);
    expect(()=>rateBucketId('attacker-scope','foo')).toThrow();
    expect(rateBucketId('auth-login-ip','key')).not.toBe(rateBucketId('auth-refresh','key'));
    expect(Object.keys(RATE_POLICIES)).toHaveLength(6);
  });
  it('fails closed if durable storage is unavailable or returns an unconfirmed outcome',async()=>{
    const store={findOneAndUpdate:vi.fn(async()=>{throw new Error('timeout');})};
    await expect(createDurableRateLimiter({scope:'public-lookup',collection:()=>store}).check('key')).rejects.toMatchObject({status:503,code:'RATE_LIMIT_UNAVAILABLE'});
    expect(store.findOneAndUpdate).toHaveBeenCalledTimes(1);
    store.findOneAndUpdate.mockResolvedValue(null);
    await expect(createDurableRateLimiter({scope:'public-lookup',collection:()=>store}).check('key')).rejects.toMatchObject({status:503});
  });
  it('requires confirmed shared employee policy writes',async()=>{
    const updateOne=vi.fn(async()=>({acknowledged:true,matchedCount:1,modifiedCount:1}));
    const session={};
    await lockDevicePolicy({Employee:{updateOne}},'e1',session);
    expect(updateOne).toHaveBeenCalledWith({_id:'e1',isDeleted:{$ne:true}},{$inc:{devicePolicyRevision:1}},{session});
    updateOne.mockResolvedValue({acknowledged:true,matchedCount:1,modifiedCount:0});
    await expect(lockDevicePolicy({Employee:{updateOne}},'e1',session)).rejects.toMatchObject({code:'DEVICE_POLICY_UNAVAILABLE'});
  });
});
