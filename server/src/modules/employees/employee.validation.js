import { z } from 'zod';
import { PhoneNumberVO } from '../../shared/domain/phone-number.vo.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

// EMP-S19: Pragmatic password hygiene engine
export const passwordSchema = z
  .string()
  .min(4, 'كلمة المرور يجب أن لا تقل عن 4 أحرف أو أرقام')
  .max(128)
  .refine(
    (val) => !['0000', '1234', '1111', '12345'].includes(val.trim()),
    'كلمة المرور بديهية جداً، يرجى اختيار كلمة مرور أقوى لحماية الحساب'
  );

export const employeeIdParams = z.object({ id: objectId }).strict();

export const employeesQuery = z
  .object({
    search: z.string().trim().max(100).optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10) // EMP-U11: Support 10, 25, 50, 100 rows per page
  })
  .strict();

export const employeeDetailsQuery = z
  .object({
    include: z
      .string()
      .optional()
      .transform((value, ctx) => {
        const values = value ? [...new Set(value.split(',').filter(Boolean))] : [];
        const allowed = new Set(['password', 'devices', 'attendance', 'permissions', 'activity']);
        if (values.length > 5 || values.some((item) => !allowed.has(item))) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid employee include list' });
          return z.NEVER;
        }
        return values;
      }),
    activityPage: z.coerce.number().int().min(1).default(1).optional(),
    activityLimit: z.coerce.number().int().min(1).max(10).default(10).optional(),
    attendancePage: z.coerce.number().int().min(1).default(1).optional(),
    attendanceLimit: z.coerce.number().int().min(1).max(10).default(10).optional()
  })
  .strict();

export const employeeDevicesQuery = z
  .object({
    employeeId: objectId.optional(),
    status: z.enum(['PENDING', 'APPROVED', 'BLOCKED']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10)
  })
  .strict();

export const phoneSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    try {
      const vo = new PhoneNumberVO(val);
      return vo.value;
    } catch (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err.message || 'رقم الهاتف يجب أن يكون رقماً مصرياً صالحاً مكوناً من 11 رقماً'
      });
      return z.NEVER;
    }
  });

export const createEmployeeBody = z
  .object({
    employeeCode: z.string().trim().max(50).optional(), // EMP-F13: Unique employee business code
    name: z.string().trim().min(2).max(100),
    passwordPlainText: passwordSchema, // Legacy wire name; write-only credential input
    position: z.string().trim().min(2).max(100),
    phone: phoneSchema.optional().nullable(), // EMP-F18 & EMP-S10
    wage: z.number().min(0, 'الأجر يجب أن يكون رقماً موجباً').default(0), // EMP-F18 & EMP-S10
    roleId: objectId,
    status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
    workStart: time,
    workEnd: time,
    timezone: z.literal('Africa/Cairo').default('Africa/Cairo'),
    graceMinutes: z.number().int().min(0).max(180).default(0)
  })
  .strict();

export const updateEmployeeBody = z
  .object({
    employeeCode: z.string().trim().max(50).optional(), // EMP-F13
    name: z.string().trim().min(2).max(100).optional(),
    passwordPlainText: passwordSchema.optional(), // Legacy wire name; write-only credential input
    position: z.string().trim().min(2).max(100).optional(),
    phone: phoneSchema.optional().nullable(), // EMP-F18 & EMP-S10
    wage: z.number().min(0, 'الأجر يجب أن يكون رقماً موجباً').optional(), // EMP-F18 & EMP-S10
    roleId: objectId.optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    schedule: z
      .object({
        workStart: time,
        workEnd: time,
        timezone: z.literal('Africa/Cairo'),
        graceMinutes: z.number().int().min(0).max(180)
      })
      .strict()
      .optional(),
    reason: z.string().trim().min(3).max(500).optional(),
    expectedVersion: z.number().int().min(0)
  })
  .strict();

export const deleteEmployeeBody = z
  .object({ expectedVersion: z.number().int().min(0).optional() })
  .strict();

export const deviceDecisionBody = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    reason: z.string().trim().min(3).max(500).optional(),
    expectedVersion: z.number().int().min(0)
  })
  .strict();

// EMP-S04: Unified device status body
export const updateDeviceStatusBody = z
  .object({
    status: z.enum(['PENDING', 'APPROVED', 'BLOCKED']),
    name: z.string().trim().min(1).max(100).optional(),
    reason: z.string().trim().min(3).max(500).optional(),
    expectedVersion: z.number().int().min(0)
  })
  .strict();

export const permissionMatrixBody = z
  .object({
    roleId: objectId,
    permissions: z
      .array(
        z.object({ permissionKey: z.string().min(3), effect: z.enum(['ALLOW', 'DENY']) }).strict()
      )
      .max(300),
    pages: z
      .array(z.object({ pageKey: z.string().min(2), visible: z.boolean() }).strict())
      .max(100),
    expectedPermissionsVersion: z.number().int().min(1)
  })
  .strict();
