import { DateTime } from 'luxon';
import { ApiError } from '../../platform/http/api-error.js';

export function normalizeTime(timeStr) {
  if (!timeStr) return '08:00';
  const trimmed = String(timeStr).trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM|ص|م)?$/i);
  if (match) {
    let hour = parseInt(match[1], 10);
    const minute = match[2];
    const modifier = (match[3] || '').toUpperCase();
    if ((modifier === 'PM' || modifier === 'م') && hour < 12) hour += 12;
    if ((modifier === 'AM' || modifier === 'ص') && hour === 12) hour = 0;
    return `${String(hour).padStart(2, '0')}:${minute}`;
  }
  return trimmed;
}

function parseScheduleDate(attendanceDate, time, timezone) {
  const normalized = normalizeTime(time);
  const value = DateTime.fromISO(`${attendanceDate}T${normalized}`, { zone: timezone || 'Africa/Cairo' });
  if (!value.isValid)
    throw new ApiError({
      code: 'INVALID_ATTENDANCE_TIME',
      status: 422,
      messageAr: 'وقت الحضور غير صحيح'
    });
  return value;
}

export function resolveAttendanceDate(checkInAt, schedule) {
  const local = DateTime.fromJSDate(new Date(checkInAt), { zone: schedule.timezone || 'Africa/Cairo' });
  if (!local.isValid)
    throw new ApiError({
      code: 'INVALID_ATTENDANCE_TIME',
      status: 422,
      messageAr: 'وقت الحضور غير صحيح'
    });
  if (schedule.crossesMidnight) {
    const cleanWorkEnd = normalizeTime(schedule.workEnd);
    const [endHour, endMinute] = cleanWorkEnd.split(':').map(Number);
    const endToday = local.startOf('day').set({ hour: endHour || 0, minute: endMinute || 0 });
    if (local <= endToday) return local.minus({ days: 1 }).toISODate();
  }
  return local.toISODate();
}

export function calculateAttendanceMetrics({ schedule, attendanceDate, checkInAt, checkOutAt }) {
  const scheduledStart = parseScheduleDate(attendanceDate, schedule.workStart, schedule.timezone);
  let scheduledEnd = parseScheduleDate(attendanceDate, schedule.workEnd, schedule.timezone);
  if (schedule.crossesMidnight || scheduledEnd <= scheduledStart)
    scheduledEnd = scheduledEnd.plus({ days: 1 });
  const checkIn = DateTime.fromJSDate(new Date(checkInAt), { zone: schedule.timezone });
  const checkOut = checkOutAt
    ? DateTime.fromJSDate(new Date(checkOutAt), { zone: schedule.timezone })
    : null;
  if (!checkIn.isValid || (checkOut && !checkOut.isValid) || (checkOut && checkOut < checkIn))
    throw new ApiError({
      code: 'INVALID_ATTENDANCE_RANGE',
      status: 422,
      messageAr: 'وقت الانصراف يجب أن يكون بعد الحضور'
    });
  const lateMinutes = Math.max(
    0,
    Math.floor(
      checkIn.diff(scheduledStart.plus({ minutes: schedule.graceMinutes }), 'minutes').minutes
    )
  );
  const workedMinutes = checkOut
    ? Math.max(0, Math.floor(checkOut.diff(checkIn, 'minutes').minutes))
    : null;
  return {
    attendanceDate,
    scheduledStartAt: scheduledStart.toUTC().toJSDate(),
    scheduledEndAt: scheduledEnd.toUTC().toJSDate(),
    lateMinutes,
    workedMinutes
  };
}
