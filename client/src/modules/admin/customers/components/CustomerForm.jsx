import { useEffect, useState } from "react";
import { Save, UserPlus, XCircle } from "lucide-react";
import "../styles/CustomerForm.css";

export default function CustomerForm({
  onSubmit,
  initial,
  submitLabel = "إنشاء عميل",
  onCancel,
  busy = false,
}) {
  const [form, setForm] = useState({ name: "", phone: "", email: "", address: "" });
  const [confirmMerge, setConfirmMerge] = useState(false);

  useEffect(() => {
    setForm({
      name: initial?.name || "",
      phone: initial?.phone || "",
      email: initial?.email || "",
      address: initial?.address || "",
    });
  }, [initial]);

  const change = (k) => (e) => setForm((v) => ({ ...v, [k]: e.target.value }));

  const doSubmit = async () => {
    await onSubmit({
      name: form.name.trim(),
      phone: form.phone.trim(),
      email: form.email.trim() || undefined,
      address: form.address.trim() || undefined,
    });
    if (!initial) {
      setForm({ name: "", phone: "", email: "", address: "" });
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (initial && form.phone.trim() !== (initial.phone || "").trim()) {
      setConfirmMerge(true);
      return;
    }
    await doSubmit();
  };

  const ns = initial ? "customer-edit" : "customer-create";

  return (
    <form className={`customer-form ${initial ? "customer-form--edit" : "customer-form--sidebar"}`} onSubmit={submit}>
      <div className="form-group">
        <label htmlFor={`${ns}-name`}>
          <span>اسم العميل</span>
          <span className="required-star">*</span>
        </label>
        <input
          id={`${ns}-name`}
          className="customer-input"
          placeholder="اسم العميل ثلاثي أو رباعي"
          required
          minLength={2}
          value={form.name}
          disabled={busy}
          onChange={change("name")}
        />
      </div>

      <div className="form-group">
        <label htmlFor={`${ns}-phone`}>
          <span>رقم الهاتف</span>
          <span className="required-star">*</span>
        </label>
        <input
          id={`${ns}-phone`}
          className="customer-input tabular-nums"
          dir="ltr"
          placeholder="01xxxxxxxxx"
          required
          minLength={7}
          value={form.phone}
          disabled={busy}
          onChange={change("phone")}
        />
      </div>

      <div className="form-group">
        <label htmlFor={`${ns}-email`}>البريد الإلكتروني (اختياري)</label>
        <input
          id={`${ns}-email`}
          className="customer-input"
          dir="ltr"
          type="email"
          placeholder="name@example.com"
          value={form.email}
          disabled={busy}
          onChange={change("email")}
        />
      </div>

      <div className="form-group">
        <label htmlFor={`${ns}-address`}>العنوان (اختياري)</label>
        <input
          id={`${ns}-address`}
          className="customer-input"
          placeholder="العنوان أو المنطقة بالتفصيل"
          value={form.address}
          disabled={busy}
          onChange={change("address")}
        />
      </div>

      <div className="form-actions-row">
        <button className="customer-btn-submit" type="submit" disabled={busy}>
          {initial ? <Save size={16} /> : <UserPlus size={16} />}
          <span>{busy ? "جاري الحفظ..." : submitLabel}</span>
        </button>
        {onCancel && (
          <button type="button" className="customer-btn-cancel" onClick={onCancel}>
            <XCircle size={16} /> إلغاء
          </button>
        )}
      </div>

      {confirmMerge && (
        <div className="ct-modal-backdrop" role="dialog" aria-modal="true">
          <div className="ct-modal">
            <h3>تأكيد تعديل رقم الهاتف</h3>
            <p>في حال كان الرقم الجديد مسجلاً لعميل آخر، سيتم دمج الحسابين تلقائياً. هل تريد المتابعة؟</p>
            <div className="ct-modal-actions">
              <button type="button" className="customer-btn-cancel" onClick={() => setConfirmMerge(false)}>
                إلغاء
              </button>
              <button
                type="button"
                className="customer-btn-submit"
                disabled={busy}
                onClick={async () => {
                  setConfirmMerge(false);
                  await doSubmit();
                }}
              >
                تأكيد الدمج
              </button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}
