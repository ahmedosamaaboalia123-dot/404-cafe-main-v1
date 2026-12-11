import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import { ApiError } from './api-error.js';

export const RATE_COLLECTION = 'securityratebuckets';
export const RATE_BUCKETS_PER_SCOPE = 16384;
export const RATE_POLICIES = Object.freeze({
  'public-lookup': { limit: 10, windowMs: 600000, code: 'LOOKUP_RATE_LIMITED' },
  'checkout-status': { limit: 10, windowMs: 600000, code: 'LOOKUP_RATE_LIMITED' },
  'auth-login-ip': { limit: 60, windowMs: 60000 },
  'auth-login-name': { limit: 150, windowMs: 600000 },
  'auth-refresh': { limit: 60, windowMs: 60000 },
  'auth-logout': { limit: 60, windowMs: 60000 }
});
const unavailable = () => new ApiError({ code: 'RATE_LIMIT_UNAVAILABLE', status: 503, messageAr: 'خدمة الحماية غير متاحة مؤقتاً', retryable: true });
const limited = code => new ApiError({ code: code ?? 'RATE_LIMITED', status: 429, messageAr: 'محاولات كثيرة، حاول بعد قليل', retryable: true });
export function rateBucketId(scope, key) {
  if (!Object.hasOwn(RATE_POLICIES,scope)) throw new Error('UNKNOWN_RATE_SCOPE');
  const digest=createHash('sha256').update(String(key || 'unknown')).digest();
  return scope + ':' + (digest.readUInt32BE(0) % RATE_BUCKETS_PER_SCOPE);
}

// Fixed-size bucket space. Collisions share a quota (conservative); no key
// eviction, raw IP/name storage, or attacker-controlled cardinality.
// One atomic update, using the primary's clock; TTL only removes expired rows.
export function createDurableRateLimiter({scope, collection = () => mongoose.connection.db?.collection(RATE_COLLECTION)} = {}) {
  const policy=RATE_POLICIES[scope];
  if (!policy) throw new Error('UNKNOWN_RATE_SCOPE');
  return {
    async check(key) {
      const id=rateBucketId(scope,key);
      const expired={ $lte:[{ $ifNull:['$expiresAt',new Date(0)] },'$$NOW'] };
      const pipeline=[
        {$set:{ admitted:{$or:[expired,{$lt:[{$ifNull:['$count',0]},policy.limit]}]},
          count:{$cond:[expired,1,{$min:[policy.limit,{$add:[{$ifNull:['$count',0]},1]}]}]},
          expiresAt:{$cond:[expired,{$add:['$$NOW',policy.windowMs]},'$expiresAt']}}}
      ];
      let row;
      try {
        const store=collection();
        if(!store)throw unavailable();
        for(let attempt=0;attempt<3;attempt++){
          try{
            row=await store.findOneAndUpdate({_id:id},pipeline,{
              upsert:true,returnDocument:'after',includeResultMetadata:false,
              writeConcern:{w:'majority'},maxTimeMS:3000
            });
            break;
          }catch(error){
            // Only an initial concurrent insert conflict is known not to have
            // applied. Never replay an ambiguous write at application level.
            if(error?.code!==11000||attempt===2)throw error;
          }
        }
      }catch{throw unavailable();}
      if(!row||typeof row.admitted!=='boolean')throw unavailable();
      if(!row.admitted)throw limited(policy.code);
    }
  };
}
export function durableRateMiddleware(scope,keyGenerator,limiter=createDurableRateLimiter({scope})){
  return function durableRateLimit(req,res,next){
    Promise.resolve().then(()=>limiter.check(keyGenerator(req))).then(()=>next()).catch(error=>{
      if(error?.status===429)res.set('Retry-After',String(Math.ceil(RATE_POLICIES[scope].windowMs/1000)));
      next(error);
    });
  };
}
