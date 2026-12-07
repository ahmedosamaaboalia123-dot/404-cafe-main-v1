import { z } from 'zod';

const id = z.string().regex(/^[a-f\d]{24}$/i);

export const idParams = z.object({ id }).strict();
export const readyItemParams = z.object({ itemId: id }).strict();

export const readyBody = z
  .object({
    expectedVersion: z.number().int().nonnegative().optional(),
    expectedItemVersion: z.number().int().nonnegative().optional(),
    expectedOrderVersion: z.number().int().nonnegative().optional()
  })
  .strict();

export const readyWholeBody = z
  .object({
    expectedVersion: z.number().int().nonnegative().optional()
  })
  .strict();

export const heartbeatBody = z
  .object({
    station: z.string().min(1).default('default'),
    stationName: z.string().optional(),
    meta: z.record(z.any()).optional()
  })
  .strict();

export const screenQuery = z
  .object({
    group: z.enum(['online', 'tables', 'all']).default('online'),
    tab: z.enum(['current', 'ready']).default('current'),
    station: z.enum(['all', 'barista', 'kitchen', 'bakery']).default('all'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(10).default(10)
  })
  .strict();
