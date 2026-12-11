import 'dotenv/config';
import { isIP } from 'node:net';
import { z } from 'zod';

const booleanString = z.enum(['true', 'false']).transform((value) => value === 'true');
// Every entry must be a bare http(s) origin (host + optional port, no path).
// '*' is never accepted: with an explicit allowlist a misconfiguration fails
// loudly instead of silently opening the API to every website.
const corsOrigins = z
  .string()
  .default('http://localhost:3000')
  .transform((value) => value.trim().replace(/^['"]+|['"]+$/g, ''))
  .superRefine((value, ctx) => {
    for (const part of value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)) {
      if (!/^https?:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(part))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `CORS origin must be a bare http(s) origin without path or wildcard: ${part}`
        });
    }
  });
export function parseTrustedProxies(value = '') {
  const entries=String(value).split(',').map(x=>x.trim()).filter(Boolean);
  for(const entry of entries){
    const [address,prefix,...extra]=entry.split('/');
    const version=isIP(address);
    if(!version||extra.length||(prefix!==undefined&&(!/^\d+$/.test(prefix)||Number(prefix)<1||Number(prefix)>(version===4?32:128)))){
      throw new Error('HTTP_TRUSTED_PROXIES must contain explicit IP addresses or nonzero CIDR ranges');
    }
  }
  return [...new Set(entries)];
}
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  API_BASE_PATH: z
    .string()
    .regex(/^\/[a-z0-9/-]+$/)
    .default('/api/v1'),
  MONGODB_URI: z.string().min(1),
  MONGODB_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(15000),
  HTTP_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(15000),
  HTTP_SHUTDOWN_GRACE_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
  CORS_ORIGINS: corsOrigins,
  HTTP_TRUSTED_PROXIES: z.string().default(''),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  BUSINESS_TIMEZONE: z.string().default('Africa/Cairo'),
  BUSINESS_CURRENCY: z.string().length(3).default('EGP'),
  BUSINESS_NAME: z.string().min(1).default('404 Coffee'),
  BUSINESS_ADDRESS: z.string().default(''),
  TAX_RATE: z.coerce.number().min(0).max(1).default(0),
  SERVICE_RATE: z.coerce.number().min(0).max(1).default(0),
  DELIVERY_FEE: z.coerce.number().min(0).default(0),
  DEEPSEEK_API_URL: z.string().url().default('https://api.deepseek.com'),
  DEEPSEEK_API_KEY: z.string().default(''),
  DEEPSEEK_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(8000),
  MEDIA_STORAGE_DIR: z.string().min(1).default('./uploads'),
  MEDIA_URL_SECRET: z.string().min(32).default('development-media-secret-change-me-32'),
  CLOUDINARY_CLOUD_NAME: z.string().trim().default(''),
  CLOUDINARY_API_KEY: z.string().trim().default(''),
  CLOUDINARY_API_SECRET: z.string().trim().default(''),
  CLOUDINARY_FOLDER: z.string().trim().default('products'),
  ENABLE_WORKERS: booleanString.default('true'),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(10),
  OUTBOX_RETRY_BASE_MS: z.coerce.number().int().min(100).max(86400000).default(5000),
  OUTBOX_RETRY_MAX_MS: z.coerce.number().int().min(100).max(86400000).default(300000),
  OUTBOX_RETRY_JITTER_MS: z.coerce.number().int().min(0).max(86400000).default(1000),
  AUTH_ACCESS_SECRET: z.string().min(32).default('development-access-secret-change-me-32'),
  AUTH_COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  AUTH_ACCESS_KEY_ID: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).default('2026-v1'),
  AUTH_PREVIOUS_ACCESS_KEY_ID: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  AUTH_PREVIOUS_ACCESS_SECRET: z.string().min(32).optional(),
  AUTH_PREVIOUS_ACCESS_UNTIL: z.string().datetime({ offset: true }).optional(),
  AUTH_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(3600),
  AUTH_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  AUTH_REFRESH_TTL_HOURS: z.coerce.number().min(1).max(2160).default(168)
});

export function loadEnv(source = process.env) {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid environment configuration: ${details.join('; ')}`);
  }
  if (result.data.OUTBOX_RETRY_MAX_MS < result.data.OUTBOX_RETRY_BASE_MS ||
      result.data.OUTBOX_RETRY_JITTER_MS > result.data.OUTBOX_RETRY_MAX_MS) {
    throw new Error('Invalid environment configuration: outbox retry cap must cover base delay and jitter');
  }
  if (result.data.AUTH_COOKIE_SAME_SITE === 'none' && result.data.NODE_ENV !== 'production') throw new Error('AUTH_COOKIE_SAME_SITE=none requires production HTTPS');
  const rotation = [result.data.AUTH_PREVIOUS_ACCESS_KEY_ID, result.data.AUTH_PREVIOUS_ACCESS_SECRET, result.data.AUTH_PREVIOUS_ACCESS_UNTIL];
  if (rotation.some(Boolean) && (!rotation.every(Boolean) ||
      rotation[0] === result.data.AUTH_ACCESS_KEY_ID ||
      rotation[1] === result.data.AUTH_ACCESS_SECRET ||
      rotation[1]?.includes('change-me') ||
      Date.parse(rotation[2]) > Date.now() + 7 * 86400000)) {
    throw new Error('Invalid environment configuration: JWT previous key requires a distinct ID, secret and expiry within 7 days');
  }
  // The localhost default is a development convenience. In production an
  // explicit origin list is required so the API is never exposed to the wrong
  // website (or to no website) by accident.
  if (result.data.NODE_ENV === 'production') {
    if (source.CORS_ORIGINS === undefined) {
      throw new Error(
        'Invalid environment configuration: CORS_ORIGINS must be set explicitly in production'
      );
    }
    if (
      source.AUTH_ACCESS_SECRET === 'development-access-secret-change-me-32' ||
      (typeof source.AUTH_ACCESS_SECRET === 'string' && source.AUTH_ACCESS_SECRET.includes('change-me'))
    ) {
      throw new Error(
        'Invalid environment configuration: AUTH_ACCESS_SECRET cannot use the development placeholder in production'
      );
    }
    if (
      source.MEDIA_URL_SECRET === 'development-media-secret-change-me-32' ||
      (typeof source.MEDIA_URL_SECRET === 'string' && source.MEDIA_URL_SECRET.includes('change-me'))
    ) {
      throw new Error(
        'Invalid environment configuration: MEDIA_URL_SECRET cannot use the development placeholder in production'
      );
    }
  }
  return Object.freeze({
    environment: result.data.NODE_ENV,
    port: result.data.PORT,
    apiBasePath: result.data.API_BASE_PATH,
    mongo: Object.freeze({
      uri: result.data.MONGODB_URI,
      connectTimeoutMs: result.data.MONGODB_CONNECT_TIMEOUT_MS
    }),
    http: Object.freeze({
      trustedProxies: Object.freeze(parseTrustedProxies(result.data.HTTP_TRUSTED_PROXIES)),
      requestTimeoutMs: result.data.HTTP_REQUEST_TIMEOUT_MS,
      shutdownGraceMs: result.data.HTTP_SHUTDOWN_GRACE_MS,
      corsOrigins: result.data.CORS_ORIGINS.split(',')
        .map((x) => x.trim())
        .filter(Boolean)
    }),
    logLevel: result.data.LOG_LEVEL,
    business: Object.freeze({
      timezone: result.data.BUSINESS_TIMEZONE,
      currency: result.data.BUSINESS_CURRENCY.toUpperCase(),
      name: result.data.BUSINESS_NAME,
      address: result.data.BUSINESS_ADDRESS,
      taxRate: String(result.data.TAX_RATE),
      serviceRate: String(result.data.SERVICE_RATE),
      deliveryFee: String(result.data.DELIVERY_FEE)
    }),
    deepseek: Object.freeze({
      apiUrl: result.data.DEEPSEEK_API_URL,
      apiKey: result.data.DEEPSEEK_API_KEY,
      timeoutMs: result.data.DEEPSEEK_TIMEOUT_MS
    }),
    media: Object.freeze({
      storageDir: result.data.MEDIA_STORAGE_DIR,
      urlSecret: result.data.MEDIA_URL_SECRET
    }),
    cloudinary: Object.freeze({
      cloudName: result.data.CLOUDINARY_CLOUD_NAME,
      apiKey: result.data.CLOUDINARY_API_KEY,
      apiSecret: result.data.CLOUDINARY_API_SECRET,
      folder: result.data.CLOUDINARY_FOLDER
    }),
    auth: Object.freeze({
      accessSecret: result.data.AUTH_ACCESS_SECRET,
      accessKeyId: result.data.AUTH_ACCESS_KEY_ID,
      cookieSameSite: result.data.AUTH_COOKIE_SAME_SITE,
      previousAccessKeyId: result.data.AUTH_PREVIOUS_ACCESS_KEY_ID,
      previousAccessSecret: result.data.AUTH_PREVIOUS_ACCESS_SECRET,
      previousAccessUntil: result.data.AUTH_PREVIOUS_ACCESS_UNTIL ? Date.parse(result.data.AUTH_PREVIOUS_ACCESS_UNTIL) : null,
      accessTtlSeconds: result.data.AUTH_ACCESS_TTL_SECONDS,
      refreshTtlDays: result.data.AUTH_REFRESH_TTL_DAYS,
      refreshTtlHours: result.data.AUTH_REFRESH_TTL_HOURS,
      refreshTtlMs: result.data.AUTH_REFRESH_TTL_HOURS * 3_600_000
    }),
    outboxRetry: Object.freeze({
      maxAttempts: result.data.OUTBOX_MAX_ATTEMPTS,
      baseMs: result.data.OUTBOX_RETRY_BASE_MS,
      maxMs: result.data.OUTBOX_RETRY_MAX_MS,
      jitterMs: result.data.OUTBOX_RETRY_JITTER_MS
    }),
    workersEnabled: result.data.ENABLE_WORKERS
  });
}

export function redactConfig(config) {
  return {
    ...config,
    mongo: { ...config.mongo, uri: '[REDACTED]' },
    deepseek: { ...config.deepseek, apiKey: config.deepseek.apiKey ? '[REDACTED]' : '' },
    media: { ...config.media, urlSecret: config.media.urlSecret ? '[REDACTED]' : '' },
    cloudinary: {
      ...config.cloudinary,
      apiKey: config.cloudinary.apiKey ? '[REDACTED]' : '',
      apiSecret: config.cloudinary.apiSecret ? '[REDACTED]' : ''
    },
    auth: { ...config.auth, accessSecret: '[REDACTED]', previousAccessSecret: config.auth.previousAccessSecret ? '[REDACTED]' : undefined }
  };
}

/**
 * Strict production startup validation gate (DEP-05)
 * Halts server boot immediately if required production secrets are absent or weak.
 */
export function assertProductionReadiness(source = process.env) {
  if (source.NODE_ENV !== 'production') return true;
  if (!source.AUTH_ACCESS_SECRET || source.AUTH_ACCESS_SECRET.length < 32 || source.AUTH_ACCESS_SECRET.includes('change-me')) {
    throw new Error('Production boot failure: AUTH_ACCESS_SECRET must be explicitly set to a 32+ char secure secret');
  }
  if (!source.MEDIA_URL_SECRET || source.MEDIA_URL_SECRET.length < 32 || source.MEDIA_URL_SECRET.includes('change-me')) {
    throw new Error('Production boot failure: MEDIA_URL_SECRET must be explicitly set to a 32+ char secure secret');
  }
  if (!source.MONGODB_URI || !source.MONGODB_URI.startsWith('mongodb')) {
    throw new Error('Production boot failure: MONGODB_URI is required and must be a valid MongoDB connection string');
  }
  loadEnv(source);
  return true;
}
