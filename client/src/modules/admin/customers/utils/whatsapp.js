const EGYPT_COUNTRY = "20";
const EGYPT_MOBILE_PATTERN = /^20(10|11|12|15)\d{8}$/;
const ARABIC_INDIC_DIGITS = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

function toAsciiDigits(value = "") {
  return String(value ?? "").replace(/[٠-٩۰-۹]/g, (d) => ARABIC_INDIC_DIGITS[d] ?? d);
}

export function normalizeWhatsappNumber(phone = "") {
  let digits = toAsciiDigits(phone).replace(/\D/g, "");
  if (digits.startsWith(`00${EGYPT_COUNTRY}`)) {
    digits = `${EGYPT_COUNTRY}${digits.slice(4).replace(/^0(?=\d{10}$)/, "")}`;
  } else if (digits.startsWith(EGYPT_COUNTRY) && digits.length >= 11) {
    digits = `${EGYPT_COUNTRY}${digits.slice(2).replace(/^0(?=\d{10}$)/, "")}`;
  } else if (digits.startsWith("0")) {
    digits = `${EGYPT_COUNTRY}${digits.slice(1)}`;
  }
  return digits;
}

export function isEgyptianMobileWhatsapp(phone = "") {
  return EGYPT_MOBILE_PATTERN.test(normalizeWhatsappNumber(phone));
}

export function buildWhatsappUrl(phone, message = "") {
  if (!isEgyptianMobileWhatsapp(phone)) return null;
  const number = normalizeWhatsappNumber(phone);
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}
