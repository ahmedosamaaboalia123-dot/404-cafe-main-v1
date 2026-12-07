import { z } from 'zod';
import { normalizePhone } from '../../shared/utils/normalize-phone.js';

const id = z.string().regex(/^[a-f\d]{24}$/i);
const version = z.number().int().min(0);
const phoneSchema = z
  .string()
  .trim()
  .min(7)
  .max(30)
  .refine((val) => Boolean(normalizePhone(val)), {
    message: 'رقم الهاتف غير صالح'
  });

export const idParams = z.object({ id }).strict();

export const createBody = z
  .object({
    name: z.string().trim().min(2).max(100),
    phone: phoneSchema,
    email: z.string().trim().email().max(150).optional(),
    address: z.string().trim().max(500).optional(),
    acquisitionSource: z.enum(['WALK_IN', 'ONLINE', 'DINE_IN', 'SOCIAL', 'REFERRAL', 'OTHER']).optional(),
    socialLinks: z.array(z.string().trim().max(200)).max(10).optional()
  })
  .strict();

export const updateBody = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    phone: phoneSchema.optional(),
    email: z.string().trim().email().max(150).nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    acquisitionSource: z.enum(['WALK_IN', 'ONLINE', 'DINE_IN', 'SOCIAL', 'REFERRAL', 'OTHER']).optional(),
    socialLinks: z.array(z.string().trim().max(200)).max(10).optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED', 'BLOCKED']).optional(),
    reason: z.string().trim().min(3).max(500).optional(),
    expectedVersion: version
  })
  .strict()
  .refine((v) => v.status !== 'BLOCKED' || v.reason, {
    message: 'حظر العميل يتطلب سببًا',
    path: ['reason']
  });

export const screenQuery = z
  .object({
    search: z.string().trim().max(100).optional(),
    status: z.enum(['ACTIVE', 'ARCHIVED', 'BLOCKED']).optional(),
    sortBy: z.enum(['createdAt', 'lifetimeValue', 'lastOrderAt', 'orderCount', 'normalizedName']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(10)
  })
  .strict();

export const detailQuery = z.object({ include: z.string().max(100).optional() }).strict();

export const listQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(10)
  })
  .strict();

export const templateBody = z.object({
  name: z.string().trim().min(2).max(100),
  greeting: z.string().trim().min(1).max(500),
  body: z.string().trim().min(1).max(4000),
  active: z.boolean().optional()
}).strict();

export const templateUpdateBody = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  greeting: z.string().trim().min(1).max(500).optional(),
  body: z.string().trim().min(1).max(4000).optional(),
  active: z.boolean().optional()
}).strict();

export const marketingMessageBody = z.object({
  templateId: id,
  message: z.string().trim().min(1).max(5000)
}).strict();
