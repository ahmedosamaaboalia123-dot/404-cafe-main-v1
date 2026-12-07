const ARABIC_INDIC_DIGITS = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
};

export function convertArabicIndicDigits(str) {
  if (!str) return '';
  return String(str).replace(/[٠-٩۰-۹]/g, (d) => ARABIC_INDIC_DIGITS[d] ?? d);
}

export function normalizePhone(value) {
  if (!value) return '';
  const converted = convertArabicIndicDigits(value);
  const digits = converted.replace(/\D/g, '');
  if (!digits || digits.length < 7) return '';

  let normalized = '';
  if (digits.startsWith('0020')) {
    const rest = digits.slice(4).replace(/^0(?=\d{10}$)/, '');
    normalized = rest ? `+20${rest}` : '';
  } else if (digits.startsWith('20') && digits.length >= 11) {
    const rest = digits.slice(2).replace(/^0(?=\d{10}$)/, '');
    normalized = rest ? `+20${rest}` : '';
  } else if (digits.startsWith('01') && digits.length === 11) {
    normalized = `+20${digits.slice(1)}`;
  } else if (digits.startsWith('00')) {
    const rest = digits.slice(2);
    normalized = rest.length >= 7 ? `+${rest}` : '';
  } else if (converted.trim().startsWith('+')) {
    normalized = `+${digits}`;
  } else if (digits.startsWith('0')) {
    const rest = digits.slice(1);
    normalized = rest.length >= 7 ? `+20${rest}` : '';
  } else {
    normalized = `+${digits}`;
  }

  return normalized.length >= 8 ? normalized : '';
}
