import { useMutation } from "@tanstack/react-query";
import { attendanceApi } from "@/modules/admin/employees/api/employees.api";
import { useAuthStore } from "@/store/authStore";

/**
 * useCheckOut - Resilient Attendance Check-Out Hook
 * HSB-D03: Dynamic OCC Recovery on version conflict (409 ATTENDANCE_VERSION_CONFLICT)
 * HSB-C13: Encapsulates OCC version resolution away from UI components
 * HSB-D19: Network timeout & error defense
 */
export function useCheckOut(attendanceIdOrOptions, maybeOptions) {
  const attendanceId =
    typeof attendanceIdOrOptions === "string" || typeof attendanceIdOrOptions === "number"
      ? String(attendanceIdOrOptions)
      : attendanceIdOrOptions?.attendanceId
      ? String(attendanceIdOrOptions.attendanceId)
      : null;

  const options =
    typeof attendanceIdOrOptions === "string" || typeof attendanceIdOrOptions === "number"
      ? (maybeOptions ?? {})
      : (attendanceIdOrOptions ?? {});

  return useMutation({
    mutationFn: async (idOrBody) => {
      const id =
        typeof idOrBody === "string" || typeof idOrBody === "number"
          ? String(idOrBody)
          : attendanceId ?? (idOrBody?.attendanceId ? String(idOrBody.attendanceId) : null);

      if (!id) throw new Error("معرف الحضور مطلوب لتسجيل الانصراف");

      // HSB-C13: Concurrency parameter resolution encapsulated inside hook
      let expectedVersion = 0;
      if (
        typeof idOrBody === "object" &&
        idOrBody !== null &&
        !Array.isArray(idOrBody) &&
        idOrBody.expectedVersion !== undefined
      ) {
        expectedVersion = Number(idOrBody.expectedVersion);
      } else {
        try {
          const storeAtt = useAuthStore.getState?.()?.currentAttendance;
          expectedVersion = Number(storeAtt?.version ?? 0);
        } catch {
          expectedVersion = 0;
        }
      }

      const body = { expectedVersion };

      try {
        return await attendanceApi.checkOut(id, body);
      } catch (err) {
        const isConflict = err?.response?.status === 409 || err?.status === 409;
        const errCode =
          err?.response?.data?.error?.code ||
          err?.response?.data?.code ||
          err?.code;

        // HSB-D03: Dynamic OCC Recovery - if version conflict occurs, attempt fresh fetch & retry once
        if (isConflict && errCode === "ATTENDANCE_VERSION_CONFLICT" && id) {
          try {
            const fresh = await attendanceApi.getRecord(id);
            const freshVersion = Number(
              fresh?.version ?? (fresh?.record?.version ?? (Number(body.expectedVersion || 0) + 1))
            );
            return await attendanceApi.checkOut(id, { expectedVersion: freshVersion });
          } catch {
            throw err;
          }
        }
        throw err;
      }
    },
    ...options
  });
}

export default useCheckOut;
