export function normalizeArabicName(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .trim()
    .replace(/[\u064B-\u065F\u0670]/g, '') // إزالة التشكيل (Tashkeel)
    .replace(/[إأآا]/g, 'ا')                // توحيد أشكال الألف
    .replace(/ة/g, 'ه')                     // توحيد التاء المربوطة
    .replace(/ى/g, 'ي')                     // توحيد الألف اللينة والياء
    .replace(/\s+/g, ' ');
}

export function normalizeName(value) {
  return normalizeArabicName(value);
}
