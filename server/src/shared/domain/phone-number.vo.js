// EMP-C09: Pure Domain Value Object for Egyptian Mobile Numbers (DRY & Primitive Obsession Elimination)
export class PhoneNumberVO {
  constructor(raw) {
    if (raw === null || raw === undefined || raw === '') {
      this.value = null;
      return;
    }
    const digits = String(raw).trim().replace(/\D/g, '');
    let formatted = digits;
    if (digits.startsWith('0020')) {
      const rest = digits.slice(4);
      formatted = rest.startsWith('0') ? rest : '0' + rest;
    } else if (digits.startsWith('20')) {
      const rest = digits.slice(2);
      formatted = rest.startsWith('0') ? rest : '0' + rest;
    }

    if (!/^01[0125][0-9]{8}$/.test(formatted)) {
      throw new Error('رقم الهاتف يجب أن يكون رقماً مصرياً صالحاً مكوناً من 11 رقماً يبدأ بـ 010 أو 011 أو 012 أو 015');
    }
    this.value = formatted;
    Object.freeze(this);
  }

  isValid() {
    return this.value !== null;
  }

  toString() {
    return this.value ?? '';
  }

  toJSON() {
    return this.value;
  }

  equals(other) {
    if (!other) return false;
    const otherVal = other instanceof PhoneNumberVO ? other.value : other;
    return this.value === otherVal;
  }
}
