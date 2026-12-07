import { ApiError } from './api-error.js';

/**
 * Lightweight in-memory sliding-window rate limiter for guest/public endpoints (TSV-S13).
 */
export function createRateLimiter({
  windowMs = 60_000,
  max = 20,
  keyGenerator = (req) => req.ip || 'unknown',
  messageAr = 'تم إرسال طلبات كثيرة جداً، يرجى الانتظار قليلاً ثم المحاولة مرة أخرى'
} = {}) {
  const hits = new Map();

  return function rateLimitMiddleware(req, _res, next) {
    const now = Date.now();
    const key = String(keyGenerator(req) || req.ip || 'unknown');
    const cutoff = now - windowMs;

    const existing = hits.get(key) || [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= max) {
      hits.set(key, recent);
      return next(
        new ApiError({
          code: 'RATE_LIMITED',
          status: 429,
          messageAr
        })
      );
    }

    recent.push(now);
    hits.set(key, recent);

    // Opportunistic cleanup to keep map bounded
    if (hits.size > 5000) {
      for (const [k, timestamps] of hits.entries()) {
        if (!timestamps.some((ts) => ts > cutoff)) hits.delete(k);
      }
    }

    return next();
  };
}
