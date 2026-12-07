// EMP-C09: Pure Domain Value Object for Work Schedules (DRY & Business Invariants)
export class WorkScheduleVO {
  constructor({ workStart, workEnd, timezone = 'Africa/Cairo', graceMinutes = 0 } = {}) {
    const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!timeRegex.test(workStart) || !timeRegex.test(workEnd)) {
      throw new Error('مواعيد العمل يجب أن تكون بصيغة HH:MM الصحيحة');
    }

    this.workStart = String(workStart);
    this.workEnd = String(workEnd);
    this.timezone = String(timezone || 'Africa/Cairo');
    this.graceMinutes = Math.max(0, Math.min(180, Number(graceMinutes) || 0));

    Object.freeze(this);
  }

  getDurationMinutes() {
    const [startH, startM] = this.workStart.split(':').map(Number);
    const [endH, endM] = this.workEnd.split(':').map(Number);
    let startTotal = startH * 60 + startM;
    let endTotal = endH * 60 + endM;
    if (endTotal <= startTotal) {
      endTotal += 24 * 60; // shift rolls past midnight
    }
    return endTotal - startTotal;
  }

  durationMinutes() {
    return this.getDurationMinutes();
  }

  toObject() {
    return {
      workStart: this.workStart,
      workEnd: this.workEnd,
      timezone: this.timezone,
      graceMinutes: this.graceMinutes
    };
  }

  toJSON() {
    return this.toObject();
  }

  equals(other) {
    if (!other) return false;
    const obj = other instanceof WorkScheduleVO ? other.toObject() : other;
    return (
      this.workStart === obj.workStart &&
      this.workEnd === obj.workEnd &&
      this.timezone === obj.timezone &&
      this.graceMinutes === obj.graceMinutes
    );
  }
}
