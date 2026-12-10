import React, { useMemo, useState, useEffect } from "react";
import { Bike, MapPin, PackageCheck, Phone, UserRound, X } from "lucide-react";
import { z } from "zod";
import { ORDER_FULFILLMENT } from "../services/orderGateway";
import { getCustomerProfile, saveCustomerProfile } from "../services/checkoutCustomerService";
import { hasPendingPublicOperation, verifyPublicTrackedOperation, checkoutRecoveryCode, importCheckoutRecoveryCode } from "@/api/idempotency";
import { customerOrdersApi } from "@/modules/customer/api/customerOrders.api";
import { customerStorage } from "../../services/customerStorage";
import "../styles/Checkout.css";

const EMPTY_CUSTOMER = {
  name: "",
  phone: "",
  city: "",
  area: "",
  street: "",
  building: "",
  floor: "",
  landmark: "",
};

// Arabic (all shapes: إ آ ئ ؤ ة ى) + English letters + spaces only.
const ARABIC_OR_LATIN_LETTERS = /^[\u0600-\u06FFa-zA-Z\s]+$/;

const checkoutSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "اكتب الاسم بشكل صحيح (حرفين على الأقل)")
    .max(50, "الاسم طويل جدًا")
    .regex(ARABIC_OR_LATIN_LETTERS, "الاسم يجب أن يحتوي على حروف فقط بدون أرقام أو رموز"),
  phone: z
    .string()
    .trim()
    .regex(/^01\d{9}$/, "رقم الهاتف يجب أن يكون 11 رقمًا ويبدأ بـ 01"),
});

const deliverySchema = z.object({
  city: z.string().trim().min(1, "المحافظة أو المدينة مطلوبة"),
  area: z.string().trim().min(1, "المنطقة مطلوبة"),
  street: z.string().trim().min(1, "الشارع مطلوب"),
  building: z.string().trim().min(1, "رقم المبنى مطلوب"),
});

export default function OrderCheckoutModal({ isOpen, items = [], onClose, onSubmit, addToExistingOrder = false }) {
  const [fulfillmentType, setFulfillmentType] = useState(ORDER_FULFILLMENT.TAKEAWAY_PICKUP);
  const [customer, setCustomer] = useState(EMPTY_CUSTOMER);
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [recoveredOrder, setRecoveredOrder] = useState(null);
  const [recoveryOpen,setRecoveryOpen]=useState(false);
  const [recoveryInput,setRecoveryInput]=useState("");
  const restoreCheckout=async()=>{try{await importCheckoutRecoveryCode(recoveryInput);await checkPreviousCheckout(false);}catch(error){setSubmitError(error.message || "تعذر استعادة الطلب");}};
  const checkPreviousCheckout = async (acknowledgeCompleted = false) => {
    if (!/^01\d{9}$/.test(customer.phone.trim())) {
      setSubmitError("أدخل رقم الهاتف المستخدم في الطلب السابق");
      return;
    }
    setIsSubmitting(true);
    try {
      const result = await verifyPublicTrackedOperation("public-orders.create", "checkout",
        (key) => customerOrdersApi.checkoutStatus(customer.phone.trim(), key), { acknowledgeCompleted });
      setRecoveredOrder(result.status === "COMPLETED" && !result.cleared ? (result.orderNumber || "confirmed") : null);
      setSubmitError(result.status === "COMPLETED"
        ? "تم تأكيد الطلب السابق." + (result.orderNumber ? " رقم الطلب: " + result.orderNumber : " تواصل مع الكافيه لمعرفة رقم الطلب.") + " لا ترسل نفس الطلب مرة أخرى."
        : result.cleared ? "ثبت عدم تنفيذ الطلب السابق؛ يمكنك إرسال طلب جديد."
        : "لم يتم تأكيد النتيجة؛ لا تعِد إرسال الطلب وتواصل مع الكافيه.");
    } catch {
      setSubmitError("تعذر التحقق؛ لا تعِد إرسال الطلب.");
    } finally { setIsSubmitting(false); }
  };

  // Prefill name + phone from the saved customer profile when the modal opens,
  // so the customer's last-used details are ready without re-typing.
  useEffect(() => {
    if (isOpen) {
      const profile = { ...getCustomerProfile(), ...customerStorage.loadProfile() };
      setCustomer((current) => ({ ...current, ...Object.fromEntries(Object.keys(EMPTY_CUSTOMER).map((key) => [key, profile[key] || current[key]])) }));
    }
  }, [isOpen]);

  const subtotal = useMemo(
    () => items.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 1), 0),
    [items]
  );
  const total = subtotal;

  if (!isOpen) return null;

  const updateField = (field, value) => {
    // Hard-enforce the input format while typing: name = letters/spaces only,
    // phone = digits only (max 11 digits).
    let nextValue = value;
    if (field === "name") nextValue = value.replace(/[^\u0600-\u06FFa-zA-Z\s]/g, "");
    if (field === "phone") nextValue = value.replace(/\D/g, "").slice(0, 11);
    setCustomer((current) => ({ ...current, [field]: nextValue }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setSubmitError("");
  };

  const validate = () => {
    if (addToExistingOrder) return items.length > 0;
    const nextErrors = {};
    const parsed = checkoutSchema.safeParse(customer);
    if (!parsed.success) {
      parsed.error.issues.forEach((issue) => {
        const key = issue.path[0];
        if (key && !nextErrors[key]) nextErrors[key] = issue.message;
      });
    }
    if (fulfillmentType === ORDER_FULFILLMENT.ONLINE_DELIVERY) {
      const parsedDelivery = deliverySchema.safeParse(customer);
      if (!parsedDelivery.success) {
        parsedDelivery.error.issues.forEach((issue) => {
          const key = issue.path[0];
          if (key && !nextErrors[key]) nextErrors[key] = issue.message;
        });
      }
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = async () => {
    if (!validate() || items.length === 0) return;
    setIsSubmitting(true);
    setSubmitError("");
    try {
      await onSubmit({ fulfillmentType, customer, items });
      // Save the customer's details so the tracking search + next checkout
      // auto-fill. Keep the data on screen (do not clear the form).
      if (!addToExistingOrder) saveCustomerProfile({ name: customer.name.trim(), phone: customer.phone.trim() });
      setErrors({});
    } catch (error) {
      const code = error?.response?.data?.error?.code || error?.code;
      const timedOut = code === "ECONNABORTED" || /timeout/i.test(String(error?.message || ""));
      setSubmitError(
        error?.unknownOutcome || timedOut
          ? "نتيجة الطلب غير مؤكدة؛ تحقق من الطلب السابق قبل إعادة الإرسال"
          : error?.response?.data?.error?.messageAr ||
            error?.message ||
            "تعذر تأكيد الطلب، راجع البيانات وحاول مرة أخرى"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const field = (name, label, placeholder, Icon = MapPin, extra = {}) => (
    <label className="checkout-field">
      <span>{label}</span>
      <div className={errors[name] ? "checkout-input-wrap has-error" : "checkout-input-wrap"}>
        <Icon size={17} />
        <input
          value={customer[name]}
          onChange={(event) => updateField(name, event.target.value)}
          placeholder={placeholder}
          aria-invalid={Boolean(errors[name])}
          {...extra}
        />
      </div>
      {errors[name] && <small>{errors[name]}</small>}
    </label>
  );

  return (
    <div className="checkout-modal-backdrop" onClick={onClose}>
      <section className="checkout-modal" onClick={(event) => event.stopPropagation()}>
        <header className="checkout-header">
          <div>
            <h2>تأكيد الطلب</h2>
            <p>اختر طريقة استلام الطلب وأدخل بياناتك</p>
          </div>
          <button type="button" className="checkout-close-btn" onClick={onClose} aria-label="إغلاق"><X size={20} /></button>
        </header>

        {!addToExistingOrder && <div className="checkout-type-grid">
          <button type="button" className={fulfillmentType === ORDER_FULFILLMENT.TAKEAWAY_PICKUP ? "active" : ""} onClick={() => setFulfillmentType(ORDER_FULFILLMENT.TAKEAWAY_PICKUP)}>
            <PackageCheck size={22} />
            <strong>تيك أواي</strong>
            <span>استلام من الفرع</span>
          </button>
          <button type="button" className={fulfillmentType === ORDER_FULFILLMENT.ONLINE_DELIVERY ? "active" : ""} onClick={() => setFulfillmentType(ORDER_FULFILLMENT.ONLINE_DELIVERY)}>
            <Bike size={22} />
            <strong>أونلاين</strong>
            <span>توصيل إلى عنوانك</span>
          </button>
        </div>}

        {!addToExistingOrder && <div className="checkout-form-grid">
          {field("name", "الاسم", "اكتب اسمك", UserRound, { inputMode: "text", autoComplete: "name" })}
          {field("phone", "رقم الهاتف", "01xxxxxxxxx", Phone, { inputMode: "numeric", autoComplete: "tel", maxLength: 11 })}
          {fulfillmentType === ORDER_FULFILLMENT.ONLINE_DELIVERY && (
            <>
              {field("city", "المحافظة أو المدينة", "مثال: البحيرة")}
              {field("area", "المنطقة", "مثال: إيتاي البارود")}
              {field("street", "الشارع", "اسم الشارع")}
              {field("building", "رقم المبنى", "رقم المبنى")}
              {field("floor", "الدور والشقة (اختياري)", "مثال: الدور 3، شقة 6")}
              {field("landmark", "علامة مميزة (اختياري)", "بجوار المحطة")}
            </>
          )}
        </div>}

        <footer className="checkout-footer">
          {submitError && <p className="checkout-submit-error" role="alert">{submitError}</p>}
          {!addToExistingOrder && hasPendingPublicOperation("public-orders.create", "checkout") && (
            <button type="button" disabled={isSubmitting} onClick={() => checkPreviousCheckout(false)} style={{ minHeight: 44 }}>تحقق من حالة الطلب السابق</button>
          )}
          {!addToExistingOrder && <div><button type="button" onClick={()=>setRecoveryOpen(x=>!x)}>استعادة طلب من جهاز آخر</button>
            {recoveryOpen && <div><p>استخدم رقم الهاتف الأصلي ورمز الاستعادة الخاص بطلبك. لا تشارك الرمز مع الآخرين.</p>
              {checkoutRecoveryCode() ? <label>رمز الاستعادة الحالي<input readOnly value={checkoutRecoveryCode()} /></label> : <><label>رمز الاستعادة<input value={recoveryInput} onChange={event=>setRecoveryInput(event.target.value)} autoComplete="off" /></label><button type="button" disabled={isSubmitting} onClick={restoreCheckout}>تحقق من الرمز</button></>}
            </div>}
          </div>}
          {!addToExistingOrder && recoveredOrder && (
            <button type="button" disabled={isSubmitting} onClick={() => checkPreviousCheckout(true)} style={{ minHeight: 44 }}>أقر بأن الطلب السابق تم تنفيذه، وأريد بدء طلب مختلف</button>
          )}
          <div className="checkout-total"><span>الإجمالي</span><strong>{total} ج.م</strong></div>
          <button type="button" className="checkout-primary-btn" disabled={isSubmitting || (!addToExistingOrder && hasPendingPublicOperation("public-orders.create", "checkout"))} onClick={handleSubmit}>
            {isSubmitting ? "جاري الحفظ..." : addToExistingOrder ? "إضافة المنتجات للطلب" : "تأكيد وإنشاء الطلب"}
          </button>
        </footer>
      </section>
    </div>
  );
}
