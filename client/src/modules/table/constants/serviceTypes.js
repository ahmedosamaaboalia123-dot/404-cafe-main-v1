// TSV-C07: single source of truth for table service types on the client.
export const SERVICE_TYPE_META = Object.freeze({
  CALL_WAITER: { title: "مناداة جرسون", text: "اطلب حضور الجرسون للطاولة", adminLabel: "مناداة جرسون" },
  WATER_REQUEST: { title: "طلب مياه", text: "اطلب مياه للطاولة", adminLabel: "طلب مياه" },
  PARTY_SURPRISE: { title: "تجهيز مفاجأة حفلة", text: "اطلب تجهيز مفاجأة للطاولة", adminLabel: "تجهيز مفاجأة حفلة" },
  BILL_REQUEST: { title: "طلب الحساب", text: "اطلب تجهيز فاتورة الطاولة", adminLabel: "طلب الحساب" },
  REPORT_PROBLEM: { title: "ظهور مشكلة", text: "أبلغ الجرسون عن مشكلة", adminLabel: "ظهور مشكلة" },
});

export const SERVICE_TYPES = Object.freeze(Object.keys(SERVICE_TYPE_META));

export const adminTypeText = Object.freeze(
  Object.fromEntries(SERVICE_TYPES.map((type) => [type, SERVICE_TYPE_META[type].adminLabel]))
);

// TSV-F12: tailored confirmation copy (never spoil party surprises).
export function confirmationMessage(type, tableNumber) {
  switch (type) {
    case "BILL_REQUEST":
      return `تم استلام طلب الحساب لطاولة رقم ${tableNumber}، سيصلك الكاشير بالفاتورة قريباً`;
    case "PARTY_SURPRISE":
      return "تم استلام طلبك، سنتواصل معك بخصوص التفاصيل";
    case "WATER_REQUEST":
      return `تم إرسال طلب المياه لطاولة رقم ${tableNumber}`;
    case "REPORT_PROBLEM":
      return "تم إبلاغ الفريق بالمشكلة وسيتم التعامل معها فوراً";
    default:
      return `الجرسون في الطريق إلى طاولة رقم ${tableNumber}`;
  }
}
