import { ApiError } from '../../platform/http/api-error.js';

export const MAX_ACTIVE_DEVICES = 5;
export const activeDeviceFilter = employeeId => ({
  employeeId, status: { $in: ['APPROVED', 'PENDING'] }
});
export function deviceLimitError() {
  return new ApiError({ code: 'MAX_DEVICES_EXCEEDED', status: 409,
    messageAr: 'تم بلوغ الحد الأقصى للأجهزة النشطة أو قيد الاعتماد (5 أجهزة)' });
}

// Force a write conflict on the same employee for ALL admissions and status
// transitions. MongoDB snapshot reads alone cannot prevent count/write skew.
export async function lockDevicePolicy(models, employeeId, session) {
  const result = await models.Employee.updateOne(
    { _id: employeeId, isDeleted: { $ne: true } },
    { $inc: { devicePolicyRevision: 1 } },
    { session }
  );
  if (!result?.acknowledged || result.matchedCount !== 1 || result.modifiedCount !== 1) {
    throw new ApiError({ code: 'DEVICE_POLICY_UNAVAILABLE', status: 409,
      messageAr: 'تعذر التحقق من سياسة أجهزة الموظف' });
  }
}
