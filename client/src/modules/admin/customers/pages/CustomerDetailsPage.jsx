import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowRight, Copy, MessageCircle, Pencil, Send, Star, Trash2, Undo2 } from "lucide-react";
import { beginOperation, finishOperation } from "@/api/idempotency";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { Money, PrintDocument } from "@/shared/components";
import CustomerForm from "../components/CustomerForm";
import { customersApi } from "../api/customers.api";
import { ordersApi } from "../../orders/api/orders.api";
import OrderInvoiceSheet from "../../orders/components/OrderInvoiceSheet";
import { buildWhatsappUrl } from "../utils/whatsapp";
import "../styles/CustomerDetailsPage.css";

const msg = (e) =>
  e?.response?.data?.error?.messageAr ||
  e?.response?.data?.message ||
  e.message;

const statusLabel = (s) =>
  s === "ACTIVE"
    ? "نشط"
    : s === "ARCHIVED"
      ? "مؤرشف"
      : s === "BLOCKED"
        ? "محظور"
        : s || "—";

export default function CustomerDetailsPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const scope = useRef(`customer:update:${id}`);

  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(Boolean(loc?.state?.edit));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const load = async () => {
    try {
      setData(await customersApi.details(id, "orders,reviews,marketing"));
      setError("");
    } catch (e) {
      setError(msg(e));
    }
  };

  useEffect(() => {
    load();
  }, [id]);

  const update = async (payload) => {
    setBusy(true);
    try {
      await customersApi.update(
        id,
        {
          name: payload.name,
          address: payload.address || null,
          expectedVersion: data.customer.version,
        },
        beginOperation(scope.current)
      );
      finishOperation(scope.current);
      setEditing(false);
      await load();
    } catch (e) {
      setError(msg(e));
      throw e;
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = async () => {
    const c = data.customer;
    setConfirming(true);
    try {
      const opScope = `customer:status:${id}`;
      await customersApi.update(
        id,
        {
          status: c.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE",
          expectedVersion: c.version ?? 0,
        },
        beginOperation(opScope)
      );
      finishOperation(opScope);
      setArchiving(false);
      setError("");
      await load();
    } catch (e) {
      setError(msg(e));
    } finally {
      setConfirming(false);
    }
  };

  if (!data) {
    return (
      <div className="customer-details-page">
        <PageHeader title="تفاصيل العميل" breadcrumbs={["الرئيسية", "العملاء", "جاري التحميل..."]} />
        <div className="customer-details-loading">{error || "جاري تحميل بيانات العميل..."}</div>
      </div>
    );
  }

  const c = data.customer;
  const orders = data.orders?.items || data.orders || [];
  const reviews = data.reviews?.items || data.reviews || [];
  const marketing = data.marketing || { total: 0, items: [] };

  return (
    <div className="customer-details-page">
      <PageHeader
        title={`ملف العميل: ${c.name}`}
        breadcrumbs={["الرئيسية", "العملاء", c.name]}
        actions={
          <button className="customer-details-back-btn" onClick={() => nav("/admin/customers")}>
            <ArrowRight size={16} />
            <span>رجوع للعملاء</span>
          </button>
        }
      />

      {error && <p role="alert" className="customer-details-error-banner">{error}</p>}

      {c.status === "BLOCKED" && (
        <div className="customer-blocked-alert" role="alert">
          <strong>تنبيه:</strong> هذا العميل محظور من تقديم طلبات جديدة
          {c.blockReason ? ` — سبب الحظر: ${c.blockReason}` : ""}
        </div>
      )}

      {/* 2-Column Split Workspace */}
      <div className="customer-split-workspace">
        {/* Right Sidebar Column (320px) */}
        <aside className="customer-sidebar-panel">
          {/* Customer Profile Card */}
          <section className="customer-panel-card customer-profile-card">
            <div className="panel-card-header">
              <span className="panel-card-title">الملف التعريفي للعميل</span>
              <span className={`customer-status-badge status-${String(c.status || "").toLowerCase()}`}>
                {statusLabel(c.status)}
              </span>
            </div>

            <div className="customer-profile-heading">
              <h2 className="customer-profile-name">{c.name}</h2>
            </div>

            <div className="profile-meta-list">
              <div className="profile-meta-item">
                <span className="meta-label">رقم الهاتف</span>
                <div className="phone-interactive-row">
                  <span className="meta-value tabular-nums" dir="ltr">
                    {c.phone || "—"}
                  </span>
                  {c.phone && (
                    <div className="phone-quick-actions">
                      <button
                        type="button"
                        className="phone-tool-btn"
                        title="نسخ رقم الهاتف"
                        aria-label="نسخ رقم الهاتف"
                        onClick={() => navigator.clipboard?.writeText(c.phone)}
                      >
                        <Copy size={13} />
                      </button>
                      {buildWhatsappUrl(c.phone) && (
                        <a
                          href={buildWhatsappUrl(c.phone)}
                          target="_blank"
                          rel="noreferrer"
                          className="phone-tool-btn phone-tool-btn--wa"
                          title="مراسلة واتساب"
                          aria-label="مراسلة واتساب"
                        >
                          <MessageCircle size={13} />
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="profile-meta-item">
                <span className="meta-label">العنوان</span>
                <span className="meta-value">{c.address || "—"}</span>
              </div>

              <div className="profile-meta-item">
                <span className="meta-label">إجمالي المشتريات</span>
                <span className="meta-value meta-value--highlight tabular-nums">
                  <Money value={c.lifetimeValue || 0} />
                </span>
              </div>

              <div className="profile-meta-item">
                <span className="meta-label">إجمالي الطلبات</span>
                <span className="meta-value tabular-nums">{c.orderCount ?? 0}</span>
              </div>

              <div className="profile-meta-item">
                <span className="meta-label">الطلبات المكتملة</span>
                <span className="meta-value tabular-nums">{c.completedOrderCount ?? 0}</span>
              </div>

              <div className="profile-meta-item">
                <span className="meta-label">رقم الإصدار</span>
                <span className="meta-value tabular-nums">{c.version ?? 0}</span>
              </div>
            </div>
          </section>

          {/* Quick Actions Card */}
          <section className="customer-panel-card">
            <div className="panel-card-header">
              <span className="panel-card-title">إجراءات الحساب</span>
            </div>
            <div className="customer-actions-vertical">
              <button
                type="button"
                className="customer-btn-action btn-edit-profile"
                onClick={() => setEditing((prev) => !prev)}
              >
                <Pencil size={15} />
                <span>{editing ? "إلغاء نموذج التعديل" : "تعديل بيانات العميل"}</span>
              </button>

              <button
                type="button"
                className={`customer-btn-action ${c.status === "ACTIVE" ? "btn-danger-profile" : "btn-restore-profile"}`}
                onClick={() => setArchiving(true)}
              >
                {c.status === "ACTIVE" ? <Trash2 size={15} /> : <Undo2 size={15} />}
                <span>{c.status === "ACTIVE" ? "أرشفة العميل" : "استعادة العميل"}</span>
              </button>

              <button
                type="button"
                className="customer-btn-action btn-marketing-profile"
                onClick={() => nav("/admin/customers/marketing")}
              >
                <Send size={15} />
                <span>إرسال رسالة تسويقية</span>
              </button>
            </div>
          </section>

          {/* Reviews Summary Card */}
          <section className="customer-panel-card">
            <div className="panel-card-header">
              <span className="panel-card-title">تقييمات العميل</span>
              <span className="customer-count-pill tabular-nums">{reviews.length} تقييم</span>
            </div>
            {reviews.length ? (
              <div className="customer-reviews-list">
                {reviews.map((r) => (
                  <div key={r.id} className="customer-review-item">
                    <div className="review-item-header">
                      <span className="review-rating-badge tabular-nums">
                        <Star size={12} className="star-icon" /> {r.rating}/5
                      </span>
                      {r.createdAt && (
                        <span className="review-date tabular-nums">
                          {new Date(r.createdAt).toLocaleDateString("ar-EG")}
                        </span>
                      )}
                    </div>
                    <p className="review-comment-text">{r.comment || "بدون تعليق مكتوب"}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="sidebar-empty-text">لا توجد تقييمات مسجلة لهذا العميل بعد.</p>
            )}
          </section>
        </aside>

        {/* Main Workspace Column (1fr) */}
        <main className="customer-main-workspace">
          {/* Conditional Edit Form Card */}
          {editing && (
            <section className="customer-panel-card customer-edit-card">
              <div className="panel-card-header">
                <span className="panel-card-title">تعديل بيانات العميل</span>
                <span className="panel-badge-sub">تحديث فوري</span>
              </div>
              <CustomerForm
                initial={c}
                submitLabel="حفظ التعديلات"
                busy={busy}
                onCancel={() => setEditing(false)}
                onSubmit={update}
              />
            </section>
          )}

          {/* Orders History Card */}
          <section className="customer-panel-card customer-table-card">
            <div className="panel-card-header customer-table-header">
              <div className="table-header-title-box">
                <span className="panel-card-title">سجل طلبات العميل</span>
                <span className="customer-count-pill tabular-nums">{orders.length} طلب</span>
              </div>
            </div>

            {orders.length ? (
              <div className="customer-table-wrapper">
                <table className="customer-erp-table">
                  <thead>
                    <tr>
                      <th style={{ width: 140 }}>رقم الطلب</th>
                      <th style={{ width: 110 }}>الحالة</th>
                      <th style={{ width: 120 }}>الإجمالي</th>
                      <th>تاريخ الطلب</th>
                      <th style={{ width: 110 }}>الفاتورة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((o) => (
                      <tr key={o.id} className="order-tr">
                        <td data-label="الطلب" className="tabular-nums">
                          <strong className="order-number-text">{o.orderNumber}</strong>
                        </td>
                        <td data-label="الحالة">
                          <span className={`order-status-badge status-${String(o.status || "").toLowerCase()}`}>
                            {o.status}
                          </span>
                        </td>
                        <td data-label="الإجمالي" className="tabular-nums font-bold">
                          <Money value={o.total || o.totals?.total || 0} />
                        </td>
                        <td data-label="التاريخ" className="tabular-nums">
                          {o.createdAt ? new Date(o.createdAt).toLocaleString("ar-EG") : "—"}
                        </td>
                        <td data-label="الفاتورة">
                          <PrintDocument
                            title={`فاتورة ${o.orderNumber}`}
                            loadPrintData={() => ordersApi.print(o.id)}
                            render={(invoiceData) => <OrderInvoiceSheet payload={invoiceData} />}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="customer-empty-table-state">لا توجد طلبات مسجلة لهذا العميل بعد.</div>
            )}
          </section>

          {/* Marketing Messages History Card */}
          <section className="customer-panel-card customer-table-card">
            <div className="panel-card-header customer-table-header">
              <div className="table-header-title-box">
                <span className="panel-card-title">سجل الرسائل التسويقية المرسلة</span>
                <span className="customer-count-pill tabular-nums">{marketing.total || 0} رسالة</span>
              </div>
              {marketing.items?.[0] && (
                <span className="marketing-last-sent tabular-nums">
                  آخر إرسال: {new Date(marketing.items[0].sentAt).toLocaleString("ar-EG")}
                </span>
              )}
            </div>

            {marketing.items?.length ? (
              <div className="customer-table-wrapper">
                <table className="customer-erp-table">
                  <thead>
                    <tr>
                      <th style={{ width: 170 }}>التاريخ</th>
                      <th style={{ width: 150 }}>اسم القالب</th>
                      <th>نص الرسالة</th>
                      <th style={{ width: 140 }}>الموظف المرسل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {marketing.items.map((item) => (
                      <tr key={item.id} className="marketing-tr">
                        <td data-label="التاريخ" className="tabular-nums">
                          {new Date(item.sentAt).toLocaleString("ar-EG")}
                        </td>
                        <td data-label="القالب">
                          <strong className="template-name-text">{item.templateName}</strong>
                        </td>
                        <td data-label="نص الرسالة" className="message-content-cell">
                          {item.message}
                        </td>
                        <td data-label="الموظف">{item.employeeName || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="customer-empty-table-state">لا توجد رسائل تسويقية مسجلة لهذا العميل.</div>
            )}
          </section>
        </main>
      </div>

      {/* Archiving / Restore Modal */}
      {archiving && (
        <div className="ct-modal-backdrop" role="dialog" aria-modal="true" aria-label="تأكيد تغيير الحالة">
          <div className="ct-modal">
            <h3>{c.status === "ACTIVE" ? "أرشفة العميل" : "استعادة العميل"}</h3>
            <p className="modal-lead-text">
              {c.name} — <span dir="ltr">{c.phone}</span>
            </p>
            <p className="modal-desc-text">
              {c.status === "ACTIVE"
                ? "سيتم نقل العميل إلى الأرشيف ولن يظهر في القوائم النشطة، مع الحفاظ على سجل الطلبات والتقييمات."
                : "سيتم إعادة العميل إلى القوائم النشطة."}
            </p>
            <div className="ct-modal-actions">
              <button type="button" className="modal-btn-cancel" onClick={() => setArchiving(false)}>
                إلغاء
              </button>
              <button
                type="button"
                className={`modal-btn-confirm ${c.status === "ACTIVE" ? "btn-danger" : "btn-primary"}`}
                disabled={confirming}
                onClick={changeStatus}
              >
                {confirming ? "جاري الحفظ..." : "تأكيد"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
