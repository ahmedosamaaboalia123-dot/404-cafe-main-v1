import { z } from 'zod';

export const loginBody = z
  .object({
    name: z.string().trim().min(2).max(100),
    password: z.string().min(1).max(128), // allows checking against stored password
    fingerprint: z.string().min(8).max(512),
    device: z
      .object({
        name: z.string().max(100).optional(),
        browser: z.string().max(100).optional(),
        os: z.string().max(100).optional()
      })
      .strict()
  })
  .strict();

export const refreshBody = z.object({ refreshToken: z.string().min(32).max(256).optional() }).strict();

export const logoutBody = z
  .object({ refreshToken: z.string().min(32).max(256).optional(), allSessions: z.boolean().default(false) })
  .strict();
