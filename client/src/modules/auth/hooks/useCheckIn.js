import { useMutation } from "@tanstack/react-query";
import { attendanceApi } from "@/modules/admin/employees/api/employees.api";

/**
 * useCheckIn - Resilient Attendance Check-In Hook
 * HSB-D19: Network timeout reconciliation and idempotency defense
 */
export function useCheckIn(options = {}) {
  return useMutation({
    mutationFn: async (body = {}) => {
      const idempotencyKey =
        body?.idempotencyKey ||
        (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : undefined);
      return await attendanceApi.checkIn(idempotencyKey);
    },
    ...options
  });
}

export default useCheckIn;
