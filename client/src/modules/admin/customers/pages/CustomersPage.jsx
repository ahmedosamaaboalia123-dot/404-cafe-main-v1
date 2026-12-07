import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Ban, ChevronLeft, Copy, MessageCircle, Pencil, Search, Send, Trash2, Undo2, Users } from "lucide-react";
import { beginOperation, finishOperation } from "@/api/idempotency";
import { Money, ServerPagination } from "@/shared/components";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import CustomerForm from "../components/CustomerForm";
import { customersApi } from "../api/customers.api";
import { buildWhatsappUrl } from "../utils/whatsapp";
import "../styles/CustomersPage.css";

const msg = (e) => e?.response?.data?.error?.messageAr || e?.response?.data?.message || e.message;
const statusLabel = (s) => (s === "ACTIVE" ? "نشط" : s === "ARCHIVED" ? "مؤرشف" : s === "BLOCKED" ? "محظور" : s || "—");

export default function CustomersPage() {
  const nav = useNavigate();
  const scope = useRef("customer:create");
  const searchInputRef = useRef(null);

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ACTIVE");
  const [data, setData] = useState({ customers: [], pageMeta: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [archiving, setArchiving] = useState(null);
  const [blocking, setBlocking] = useState(null);
  const [blockReason, setBlockReason] = useState("");
  const [blockModalError, setBlockModalError] = useState("");

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "Escape") {
        if (archiving) setArchiving(null);
        else if (blocking) setBlocking(null);
        else if (search) {
          setSearch("");
          setPage(1);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [archiving, blocking, search]);

  const load = async () => {
    setLoading(true);
    try {
      setData(await customersApi.screen({ page, limit: 10, search: search.trim() || undefined, status }));
      setError("");
    } catch (e) {
      setError(msg(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(load, 250);
    return () => clearTimeout(timer);
  }, [page, search, status]);

  const create = async (payload) => {
    setSaving(true);
    try {
      await customersApi.create(payload, beginOperation(scope.current));
      finishOperation(scope.current);
      await load();
    } catch (e) {
      setError(msg(e));
      throw e;
    } finally {
      setSaving(false);
    }
  };

  const changeFilter = (v) => {
    setStatus(v);
    setPage(1);
  };

  const changeStatus = async () => {
    if (!archiving) return;
    const c = archiving;
    setConfirming(true);
    try {
      const opScope = `customer:status:${c.id}`;
      await customersApi.update(
        c.id,
        { status: c.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE", expectedVersion: c.version ?? 0 },
        beginOperation(opScope)
      );
      finishOperation(opScope);
      setArchiving(null);
      setError("");
      await load();
    } catch (x) {
      setError(msg(x));
    } finally {
      setConfirming(false);
    }
  };

  const rows = data.customers || [];

  return (
    <div className="customers-page">
      <PageHeader title="إدارة العملاء" breadcrumbs={["الرئيسية", "العملاء"]} />

      <div className="customers-split-workspace">
        {/* Right Sidebar Column (320px) */}
        <aside className="customers-sidebar-panel">
          {/* Create Customer Card */}
          <section className="customers-panel-card">
            <div className="panel-card-header">
              <span className="panel-card-title">تسجيل عميل جديد</span>
              <span className="panel-badge-sub">إدخال مباشر</span>
            </div>
            <CustomerForm onSubmit={create} busy={saving} />
          </section>

          {/* Marketing Tool Card */}
          <section className="customers-panel-card">
            <div className="panel-card-header">
              <span className="panel-card-title">حملات التسويق</span>
            </div>
            <p className="sidebar-hint-text">
              توجيه الرسائل الترويجية المباشرة للعملاء وقوالب العروض عبر واتساب والرسائل النصية.
            </p>
            <button
              className="customers-marketing-action-btn"
              type="button"
              onClick={() => nav("/admin/customers/marketing")}
            >
              <Send size={15} />
              <span>كتابة الرسائل التسويقية</span>
            </button>
          </section>

          {/* Stats Summary Card */}
          <section className="customers-panel-card">
            <div className="panel-card-header">
              <span className="panel-card-title">إحصائيات العملاء</span>
            </div>
            <div className="customers-stats-list">
              <div className="customers-stat-row">
                <span className="stat-label">إجمالي العملاء</span>
                <span className="stat-val">{data.summary?.total ?? rows.length}</span>
              </div>
              <div className="customers-stat-row">
                <span className="stat-label">الحالة المعروضة</span>
                <span className="stat-val stat-active">{statusLabel(status)}</span>
              </div>
              <div className="customers-stat-row">
                <span className="stat-label">العملاء في الصفحة</span>
                <span className="stat-val">{rows.length}</span>
              </div>
            </div>
          </section>
        </aside>

        {/* Main Workspace Column (1fr) */}
        <main className="customers-main-workspace">
          <section className="customers-panel-card customers-table-card">
            <div className="panel-card-header customers-table-header">
              <div className="table-header-title-box">
                <span className="panel-card-title">
                  <Users size={16} /> دليل وسجل العملاء
                </span>
                <span className="customers-count-pill tabular-nums">
                  {data.summary?.total ?? rows.length} عميل
                </span>
              </div>

              <div className="table-header-tools">
                <div className="customers-search-box">
                  <Search size={15} className="search-icon" />
                  <input
                    ref={searchInputRef}
                    className="customers-search-input"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="ابحث بالاسم أو الهاتف أو العنوان (Ctrl+K)..."
                  />
                </div>
                <select
                  className="customers-status-select"
                  value={status}
                  onChange={(e) => changeFilter(e.target.value)}
                  aria-label="تصفية حسب الحالة"
                >
                  <option value="ACTIVE">العملاء النشطون</option>
                  <option value="ARCHIVED">المؤرشفون</option>
                  <option value="BLOCKED">المحظورون</option>
                </select>
              </div>
            </div>

            {error && <p role="alert" className="customers-error-banner">{error}</p>}

            {loading ? (
              <div className="customers-loading-state">جاري تحميل بيانات العملاء...</div>
            ) : (
              <div className="customers-table-wrapper">
                <table className="customers-erp-table">
                  <thead>
                    <tr>
                      <th>اسم العميل</th>
                      <th>رقم الهاتف</th>
                      <th>العنوان</th>
                      <th style={{ width: 90 }}>الحالة</th>
                      <th style={{ width: 70 }}>الطلبات</th>
                      <th style={{ width: 70 }}>المكتملة</th>
                      <th style={{ width: 120 }}>إجمالي المشتريات</th>
                      <th style={{ width: 170 }}>الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length ? (
                      rows.map((c) => (
                        <tr
                          key={c.id}
                          className="customer-tr"
                          onClick={() => {
                            if (window.getSelection()?.toString()) return;
                            nav(`/admin/customers/${c.id}`);
                          }}
                        >
                          <td data-label="الاسم" className="col-name">
                            <strong className="customer-name-text">{c.name || "—"}</strong>
                          </td>
                          <td data-label="الهاتف" className="col-phone" onClick={(e) => e.stopPropagation()}>
                            <div className="phone-interactive-cell">
                              <span className="phone-number tabular-nums">{c.phone || "—"}</span>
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
                          </td>
                          <td data-label="العنوان" className="col-address" title={c.address || undefined}>
                            <span className="address-text">{c.address || "—"}</span>
                          </td>
                          <td data-label="الحالة" className="col-status">
                            <span className={`customer-status-badge status-${String(c.status || "").toLowerCase()}`}>
                              {statusLabel(c.status)}
                            </span>
                          </td>
                          <td data-label="الطلبات" className="col-num tabular-nums">
                            {c.orderCount ?? 0}
                          </td>
                          <td data-label="المكتملة" className="col-num tabular-nums">
                            {c.completedOrderCount ?? 0}
                          </td>
                          <td data-label="إجمالي المشتريات" className="col-total tabular-nums">
                            <Money value={c.lifetimeValue} />
                          </td>
                          <td className="col-actions" onClick={(e) => e.stopPropagation()}>
                            <div className="customer-row-actions">
                              {c.status !== "BLOCKED" && (
                                <button
                                  type="button"
                                  className="customer-action-btn btn-ban"
                                  title="حظر العميل"
                                  aria-label="حظر العميل"
                                  onClick={() => {
                                    setBlockReason("");
                                    setBlockModalError("");
                                    setBlocking(c);
                                  }}
                                >
                                  <Ban size={13} />
                                </button>
                              )}
                              <button
                                type="button"
                                className="customer-action-btn btn-edit"
                                title="تعديل العميل"
                                aria-label="تعديل العميل"
                                onClick={() => nav(`/admin/customers/${c.id}`, { state: { edit: true } })}
                              >
                                <Pencil size={13} /> تعديل
                              </button>
                              <button
                                type="button"
                                className={`customer-action-btn ${c.status === "ACTIVE" ? "btn-archive" : "btn-restore"}`}
                                title={c.status === "ACTIVE" ? "أرشفة" : "استعادة"}
                                aria-label={c.status === "ACTIVE" ? "أرشفة" : "استعادة"}
                                onClick={() => setArchiving(c)}
                              >
                                {c.status === "ACTIVE" ? <Trash2 size={13} /> : <Undo2 size={13} />}
                                {c.status === "ACTIVE" ? "أرشفة" : "استعادة"}
                              </button>
                              <button
                                type="button"
                                className="customer-action-btn btn-open"
                                aria-label={`فتح صفحة ${c.name || ""}`}
                                title="فتح ملف العميل"
                                onClick={() => nav(`/admin/customers/${c.id}`)}
                              >
                                <ChevronLeft size={15} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr className="customers-empty-row">
                        <td colSpan="8">لا يوجد عملاء مطابقون لمعايير البحث.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            <div className="customers-pagination-wrapper">
              <ServerPagination meta={data.pageMeta} disabled={loading} label="عميل" onPageChange={setPage} />
            </div>
          </section>
        </main>
      </div>

      {/* Archiving Modal */}
      {archiving && (
        <div className="ct-modal-backdrop" role="dialog" aria-modal="true" aria-label="تأكيد تغيير حالة العميل">
          <div className="ct-modal">
            <h3>{archiving.status === "ACTIVE" ? "أرشفة العميل" : "استعادة العميل"}</h3>
            <p className="modal-lead-text">
              {archiving.name} — <span dir="ltr">{archiving.phone}</span>
            </p>
            <p className="modal-desc-text">
              {archiving.status === "ACTIVE"
                ? "سيتم نقل العميل للأرشيف وإخفاؤه من القائمة النشطة مع الاحتفاظ بسجل طلباته ومشترياته."
                : "سيتم إعادة تفعيل العميل وإظهاره في دليل العملاء النشطين."}
            </p>
            <div className="ct-modal-actions">
              <button type="button" className="modal-btn-cancel" onClick={() => setArchiving(null)}>
                إلغاء
              </button>
              <button
                type="button"
                className={`modal-btn-confirm ${archiving.status === "ACTIVE" ? "btn-danger" : "btn-primary"}`}
                disabled={confirming}
                onClick={changeStatus}
              >
                {confirming ? "جاري الحفظ..." : "تأكيد"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Blocking Modal */}
      {blocking && (
        <div className="ct-modal-backdrop" role="dialog" aria-modal="true">
          <form
            className="ct-modal"
            onSubmit={async (e) => {
              e.preventDefault();
              if (confirming) return;
              const trimmedReason = blockReason.trim();
              if (trimmedReason.length < 3) {
                setBlockModalError("يرجى إدخال سبب الحظر (3 أحرف على الأقل).");
                return;
              }
              setBlockModalError("");
              setConfirming(true);
              try {
                await customersApi.update(
                  blocking.id,
                  {
                    status: "BLOCKED",
                    reason: trimmedReason,
                    expectedVersion: blocking.version ?? 0,
                  },
                  `customer:block:${blocking.id}:${Date.now()}`
                );
                setBlocking(null);
                setBlockModalError("");
                await load();
              } catch (err) {
                setBlockModalError(msg(err));
              } finally {
                setConfirming(false);
              }
            }}
          >
            <h3>حظر العميل: {blocking.name}</h3>
            <p className="modal-desc-text">أدخل سبب الحظر لمنع العميل من تقديم أي طلبات مستقبلية (3 أحرف على الأقل):</p>
            <input
              type="text"
              className="modal-input-reason"
              placeholder="اكتب سبب الحظر هنا (3 أحرف على الأقل)..."
              value={blockReason}
              onChange={(e) => {
                setBlockReason(e.target.value);
                if (blockModalError) setBlockModalError("");
              }}
              autoFocus
            />
            {blockModalError && (
              <p className="customers-error" role="alert" style={{ marginTop: "8px", marginBottom: 0 }}>
                {blockModalError}
              </p>
            )}
            <div className="ct-modal-actions">
              <button
                type="button"
                className="modal-btn-cancel"
                disabled={confirming}
                onClick={() => {
                  setBlocking(null);
                  setBlockModalError("");
                }}
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="modal-btn-confirm btn-danger"
                disabled={confirming}
              >
                {confirming ? "جاري الحظر..." : "تأكيد الحظر"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
