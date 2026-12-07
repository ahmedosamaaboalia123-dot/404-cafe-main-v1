import { useState, useEffect } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Archive,
  ArrowRight,
  Building2,
  Check,
  Copy,
  Filter,
  MessageCircle,
  Package,
  Pencil,
  Printer,
  Receipt,
  RotateCcw,
  Trash2,
  Truck,
  TrendingDown,
  TrendingUp,
  Scale,
  User
} from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { AsyncState, ConfirmAction, ConflictDialog, Money, ServerPagination } from "@/shared/components";
import { isConflict } from "@/api/apiError";
import { can } from "@/modules/auth/permissions/permission";
import { useAuthStore } from "@/store/authStore";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import SupplierEditor from "../components/SupplierEditor";
import { useSupplierDetailsQuery, useSupplierEntriesQuery } from "../hooks/supplier.queries";
import {
  useArchiveSupplier,
  useCreateSupplierEntry,
  useDeleteSupplier,
  useDeleteSupplierEntry,
  useUnarchiveSupplier,
  useUpdateSupplierEntry
} from "../hooks/supplier.mutations";
import { firstSupplierFormError, supplierEntrySchema, updateEntrySchema } from "../schemas/supplier.schema";
import "./SupplierDetailsPage.css";

const today = () => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  } catch {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
};

const operations = {
  DEBT: { label: "تسجيل دين", help: "دين علينا للمورد ولا يحرك الدرج" },
  RECEIVABLE: { label: "تسجيل مستحق لنا", help: "مستحق لنا عند المورد ولا يحرك الدرج" },
  DEBT_PAYMENT: { label: "سداد دين نقدًا", help: "يخصم من رصيد الدين ويظهر في الدرج" },
  RECEIVABLE_COLLECTION: { label: "تحصيل مستحق نقدًا", help: "يخصم من المستحق ويظهر في الدرج" },
};

const paymentMethods = {
  CASH: "نقدي (الدرج)",
  BANK_TRANSFER: "تحويل بنكي",
  INSTAPAY: "انستاباي (InstaPay)",
  VODAFONE_CASH: "محفظة إلكترونية",
  CHECK: "شيك بنكي",
  OTHER: "أخرى"
};

const kindLabel = (entry) => {
  switch (entry.kind) {
    case "DEBT": return "دين";
    case "RECEIVABLE": return "مستحق";
    case "DEBT_PAYMENT": return "سداد دين";
    case "RECEIVABLE_COLLECTION": return "تحصيل مستحق";
    default: return entry.kind || "—";
  }
};

const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("ar-EG");
};

function QuickEntryRibbon({ supplierId, accountVersion, canWrite, onSaved, onReload, setToast }) {
  const [operation, setOperation] = useState("DEBT");
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [form, setForm] = useState({ amount: "", occurredOn: today(), notes: "", referenceNo: "" });
  const [validationError, setValidationError] = useState("");

  const mutation = useCreateSupplierEntry(supplierId, {
    onSuccess: () => {
      setForm({ amount: "", occurredOn: today(), notes: "", referenceNo: "" });
      setPaymentMethod("CASH");
      setValidationError("");
      setToast?.("تم تسجيل المعاملة بنجاح وتحديث الرصيد");
      onSaved?.();
    },
  });

  // Hotkeys handling (F2 focus amount, Esc reset)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "F2") {
        e.preventDefault();
        document.getElementById("quick-entry-amount-input")?.focus();
      }
      if (e.key === "Escape") {
        document.getElementById("quick-entry-amount-input")?.blur();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  if (!canWrite) return null;

  const submit = (event) => {
    event.preventDefault();
    const parsed = supplierEntrySchema.safeParse({
      kind: operation,
      amount: form.amount,
      occurredOn: form.occurredOn,
      paymentMethod,
      referenceNo: form.referenceNo.trim() || undefined,
      notes: form.notes.trim() || undefined,
      expectedAccountVersion: accountVersion,
    });
    if (!parsed.success) {
      setValidationError(firstSupplierFormError(parsed));
      return;
    }
    mutation.mutate(parsed.data);
  };

  const isPaymentOrCollection = ["DEBT_PAYMENT", "RECEIVABLE_COLLECTION"].includes(operation);

  return (
    <div className="quick-entry-card">
      <div className="quick-entry-header">
        <div className="quick-entry-title">
          <Receipt size={17} />
          <span>تسجيل معاملة سريعة (F2)</span>
        </div>
        <div className="operation-tabs-dense" role="group" aria-label="نوع المعاملة">
          {Object.entries(operations).map(([key, item]) => (
            <button
              type="button"
              key={key}
              className={`tab-dense-btn ${operation === key ? "active" : ""}`}
              onClick={() => setOperation(key)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <p className="operation-help" style={{ margin: "0 0 10px 0", fontSize: "11.5px", color: "#8B7B6B" }}>
        {operations[operation].help}
      </p>
      <form className="quick-form-inline" onSubmit={submit}>
        <label className="dense-field">
          <span>المبلغ (ج.م) *</span>
          <input
            id="quick-entry-amount-input"
            type="number"
            min="0.01"
            step="0.01"
            required
            placeholder="0.00"
            value={form.amount}
            onChange={(e) => {
              mutation.resetAttempt();
              setValidationError("");
              setForm((curr) => ({ ...curr, amount: e.target.value }));
            }}
          />
        </label>

        {/* ISSUE-11: Payment Channel Selector */}
        {isPaymentOrCollection && (
          <label className="dense-field">
            <span>طريقة الدفع *</span>
            <select
              style={{
                height: "36px",
                padding: "0 8px",
                border: "1px solid #EDE3DA",
                borderRadius: "0px",
                backgroundColor: "#FAFAFA",
                fontFamily: "inherit",
                fontSize: "12px",
                color: "#2B211B",
                outline: "none"
              }}
              value={paymentMethod}
              onChange={(e) => {
                mutation.resetAttempt();
                setValidationError("");
                setPaymentMethod(e.target.value);
              }}
            >
              {Object.entries(paymentMethods).map(([mKey, mLabel]) => (
                <option key={mKey} value={mKey}>{mLabel}</option>
              ))}
            </select>
          </label>
        )}

        {isPaymentOrCollection && paymentMethod !== "CASH" && (
          <label className="dense-field">
            <span>رقم المرجع / التحويل</span>
            <input
              placeholder="مثال: IP-12345 أو رقم الشيك"
              value={form.referenceNo}
              onChange={(e) => {
                mutation.resetAttempt();
                setValidationError("");
                setForm((curr) => ({ ...curr, referenceNo: e.target.value }));
              }}
            />
          </label>
        )}

        <label className="dense-field">
          <span>التاريخ *</span>
          <input
            type="date"
            required
            max={today()}
            value={form.occurredOn}
            onChange={(e) => {
              mutation.resetAttempt();
              setValidationError("");
              setForm((curr) => ({ ...curr, occurredOn: e.target.value }));
            }}
          />
        </label>
        <label className="dense-field">
          <span>بيان / ملاحظات</span>
          <input
            placeholder="تفاصيل المعاملة، رقم إيصال..."
            value={form.notes}
            onChange={(e) => {
              mutation.resetAttempt();
              setValidationError("");
              setForm((curr) => ({ ...curr, notes: e.target.value }));
            }}
          />
        </label>
        <button
          type="submit"
          className="btn-submit-dense"
          disabled={mutation.isPending}
        >
          {mutation.isPending ? "جاري الحفظ..." : "حفظ القيد"}
        </button>
      </form>
      {(validationError || mutation.error) && !isConflict(mutation.error) && (
        <div role="alert" style={{ color: "#9B342E", fontSize: "12px", marginTop: "8px", fontWeight: "600" }}>
          {validationError || mutation.error?.message}
        </div>
      )}
      <ConflictDialog
        open={mutation.isError && isConflict(mutation.error)}
        onClose={mutation.resetAttempt}
        onReload={async () => {
          mutation.resetAttempt();
          await onReload?.();
        }}
        pending={false}
      />
    </div>
  );
}

function EntryRow({ entry, accountVersion, canWrite, canDelete, onReload, setToast }) {
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState("");
  const [form, setForm] = useState({ amount: entry.amount, occurredOn: entry.occurredOn, notes: entry.notes || "" });

  useEffect(() => {
    if (!editing) {
      setForm({ amount: entry.amount, occurredOn: entry.occurredOn, notes: entry.notes || "" });
      setEditError("");
    }
  }, [entry.amount, entry.occurredOn, entry.notes, editing]);

  const update = useUpdateSupplierEntry(entry.supplierId, {
    onSuccess: () => {
      setEditing(false);
      setEditError("");
      setToast?.("تم تعديل القيد وتحديث الأرصدة بنجاح");
      onReload?.();
    }
  });

  const remove = useDeleteSupplierEntry(entry.supplierId, {
    onSuccess: () => {
      setToast?.("تم حذف القيد واسترجاع الرصيد بنجاح");
      onReload?.();
    }
  });

  const submit = (event) => {
    event.preventDefault();
    const parsed = updateEntrySchema.safeParse({
      amount: form.amount,
      occurredOn: form.occurredOn,
      notes: form.notes.trim() || undefined,
      expectedAccountVersion: accountVersion
    });
    if (!parsed.success) {
      setEditError(firstSupplierFormError(parsed));
      return;
    }
    setEditError("");
    update.mutate({ entryId: entry.id, ...parsed.data });
  };

  const isDebtKind = entry.kind === 'DEBT';
  const isPaymentKind = entry.kind === 'DEBT_PAYMENT';
  const isCollectionKind = entry.kind === 'RECEIVABLE_COLLECTION';

  return (
    <>
      <tr>
        <td>
          <span style={{
            fontWeight: 700,
            color: isDebtKind ? "#9B342E" : (isPaymentKind || isCollectionKind) ? "#26713A" : "#2B211B"
          }}>
            {kindLabel(entry)}
          </span>
          {entry.origin === 'PURCHASE_INVOICE' && (
            <span className="origin-badge" title={entry.invoiceNo ? `فاتورة رقم ${entry.invoiceNo}` : 'فاتورة مشتريات'}>
              فاتورة مشتريات
            </span>
          )}
          {(entry.origin === 'PURCHASE_RETURN' || entry.origin === 'RETURN_INVOICE') && (
            <span className="origin-badge" title={entry.invoiceNo ? `مرتجع رقم ${entry.invoiceNo}` : 'مرتجع مشتريات'}>
              مرتجع مشتريات
            </span>
          )}
          {entry.origin === 'PURCHASE_RETURN_VOID' && (
            <span className="origin-badge" title="إلغاء مرتجع مشتريات">
              إلغاء مرتجع
            </span>
          )}
          {entry.paymentMethod && entry.paymentMethod !== 'CASH' && (
            <span style={{
              marginRight: "6px",
              padding: "2px 6px",
              fontSize: "10.5px",
              backgroundColor: "#E8F0FE",
              color: "#1967D2",
              border: "1px solid #C2E7FF"
            }}>
              {paymentMethods[entry.paymentMethod] || entry.paymentMethod}
            </span>
          )}
        </td>
        <td style={{
          fontWeight: 700,
          color: isDebtKind ? "#9B342E" : (isPaymentKind || isCollectionKind) ? "#26713A" : "#2B211B"
        }}>
          <Money value={entry.amount} />
        </td>
        <td style={{ color: "#9B342E", fontWeight: 700 }}><Money value={entry.debtBalanceAfter} /></td>
        <td style={{ color: "#26713A", fontWeight: 700 }}><Money value={entry.receivableBalanceAfter} /></td>
        <td>{formatDate(entry.occurredOn)}</td>
        <td>
          <div>
            <span>{entry.notes || "—"}</span>
            {entry.referenceNo && (
              <span style={{ display: "inline-block", marginInlineStart: "6px", fontSize: "11px", color: "#6B3F1D", fontWeight: 600 }}>
                [مرجع: {entry.referenceNo}]
              </span>
            )}
          </div>
          {/* Audit Transparency (ISSUE-24) */}
          {(entry.recordedByName || entry.updatedByName) && (
            <div style={{ fontSize: "11px", color: "#8B7B6B", display: "flex", gap: "6px", alignItems: "center", marginTop: "2px" }}>
              <User size={11} />
              <span>
                {entry.recordedByName ? `سجلها: ${entry.recordedByName}` : ''}
                {entry.updatedByName ? ` (عَدّلها: ${entry.updatedByName})` : ''}
              </span>
            </div>
          )}
        </td>
        <td>
          {entry.origin && entry.origin !== "MANUAL" ? (
            <span
              title="قيد تلقائي مرتبط بفاتورة مشتريات أو مرتجع — لا يُعدل يدويًا"
              style={{ fontSize: "11px", color: "#8B7B6B", fontWeight: 600 }}
            >
              قيد تلقائي
            </span>
          ) : (
            <div className="entry-actions">
              {canWrite && (
                <button
                  type="button"
                  className="btn-icon-mini"
                  aria-label="تعديل القيد"
                  title="تعديل القيد"
                  onClick={() => setEditing((value) => !value)}
                >
                  <Pencil size={14} />
                </button>
              )}
              {canDelete && (
                <ConfirmAction
                  danger
                  pending={remove.isPending}
                  title="حذف المعاملة"
                  message="سيتم حذف المعاملة وتحديث رصيد المورد تلقائيًا."
                  confirmLabel="حذف"
                  onConfirm={() => remove.mutateAsync({ entryId: entry.id, expectedAccountVersion: accountVersion })}
                  triggerClassName="btn-icon-mini"
                  style={{ color: "#9B342E", padding: 0 }}
                >
                  <Trash2 size={14} />
                </ConfirmAction>
              )}
            </div>
          )}
          {(remove.isError || update.isError) && (
            <small className="row-error" role="alert" style={{ color: "#9B342E" }}>
              {remove.error?.message || update.error?.message}
            </small>
          )}
        </td>
      </tr>
      {editing && (
        <tr>
          <td colSpan="7" style={{ background: "#FDFBF7", padding: "10px" }}>
            <form className="entry-edit-form" onSubmit={submit} style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                style={{ height: "32px", border: "1px solid #EDE3DA", borderRadius: "0px", padding: "0 8px", width: "120px" }}
                value={form.amount}
                onChange={(e) => { update.resetAttempt(); setEditError(""); setForm({ ...form, amount: e.target.value }); }}
              />
              <input
                type="date"
                required
                max={today()}
                style={{ height: "32px", border: "1px solid #EDE3DA", borderRadius: "0px", padding: "0 8px" }}
                value={form.occurredOn}
                onChange={(e) => { update.resetAttempt(); setEditError(""); setForm({ ...form, occurredOn: e.target.value }); }}
              />
              <input
                placeholder="ملاحظات"
                style={{ height: "32px", border: "1px solid #EDE3DA", borderRadius: "0px", padding: "0 8px", flex: 1 }}
                value={form.notes}
                onChange={(e) => { update.resetAttempt(); setEditError(""); setForm({ ...form, notes: e.target.value }); }}
              />
              <button
                type="submit"
                disabled={update.isPending}
                style={{ height: "32px", background: "#6B3F1D", color: "#FFF", border: "none", padding: "0 12px", cursor: "pointer" }}
              >
                {update.isPending ? "جاري الحفظ..." : "حفظ"}
              </button>
              <button
                type="button"
                onClick={() => { update.resetAttempt(); setEditError(""); setEditing(false); }}
                style={{ height: "32px", background: "#EDE3DA", color: "#2B211B", border: "none", padding: "0 12px", cursor: "pointer" }}
              >
                إلغاء
              </button>
            </form>
            {(editError || update.isError) && (
              <div role="alert" style={{ color: "#9B342E", fontSize: "12px", marginTop: "6px", fontWeight: 600 }}>
                {editError || update.error?.message}
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

export default function SupplierDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const permissions = useAuthStore((state) => state.permissions);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [kindFilter, setKindFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const [isEditingProfile, setIsEditingProfile] = useState(() => searchParams.get("edit") === "1");
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);

  const isInvalidDateRange = Boolean(fromDate && toDate && fromDate > toDate);
  const details = useSupplierDetailsQuery(id);
  const ledgerParams = {
    page,
    limit,
    ...(kindFilter ? { kind: kindFilter } : {}),
    ...(!isInvalidDateRange && fromDate ? { from: fromDate } : {}),
    ...(!isInvalidDateRange && toDate ? { to: toDate } : {})
  };
  const ledger = useSupplierEntriesQuery(id, ledgerParams);

  const canUpdate = can(permissions, "suppliers.update");
  const canWrite = can(permissions, "suppliers.account.write");
  const canDeleteSupplier = can(permissions, "suppliers.update");

  const removeSupplier = useDeleteSupplier(id, { onSuccess: () => navigate("/admin/suppliers") });
  const archiveMutation = useArchiveSupplier(id, {
    onSuccess: () => {
      removeSupplier.reset();
      details.refetch();
      showToast("تم أرشفة المورد بنجاح");
    }
  });
  const unarchiveMutation = useUnarchiveSupplier(id, {
    onSuccess: () => {
      removeSupplier.reset();
      details.refetch();
      showToast("تم تفعيل المورد بنجاح");
    }
  });

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const refetchAll = async () => {
    await Promise.all([details.refetch(), ledger.refetch()]);
  };

  // Realtime live socket subscription (ISSUE-07, ISSUE-01 & RET-19: supplier:id & aggregate:Supplier:id)
  useRealtimeRoom({
    scope: `supplier:details:${id}`,
    rooms: id ? [`supplier:${id}`, `aggregate:Supplier:${id}`] : [],
    enabled: Boolean(id),
    onEvent: () => {
      refetchAll();
    }
  });

  if (details.isLoading) return <div className="supplier-state">جاري تحميل المورد...</div>;
  if (details.isError || !details.data?.supplier) return <div className="supplier-state supplier-state--error">تعذر تحميل المورد.</div>;

  const { supplier, account, materials = [] } = details.data;
  const entries = ledger.data?.items || [];
  const accountVersion = Number(account?.version ?? 0);

  // Phone operations (ISSUE-27)
  const handleCopyPhone = () => {
    if (!supplier.phone) return;
    navigator.clipboard?.writeText?.(supplier.phone)?.catch?.(() => {});
    setCopiedPhone(true);
    showToast(`تم نسخ رقم الهاتف: ${supplier.phone}`);
    setTimeout(() => setCopiedPhone(false), 2000);
  };

  const handleOpenWhatsApp = () => {
    if (!supplier.phone) return;
    const cleanNumber = supplier.phone.replace(/[^0-9]/g, "");
    const formattedNumber = cleanNumber.startsWith("0") ? `2${cleanNumber}` : cleanNumber;
    const debtStr = account?.debtBalance ? String(account.debtBalance) : "0";
    const msg = `مرحبًا ${supplier.name}، بخصوص حسابكم لدى كافيه 404 (الرصيد المستحق: ${debtStr} ج.م)`;
    const url = `https://wa.me/${formattedNumber}?text=${encodeURIComponent(msg)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  // Print ledger sheet (ISSUE-25)
  const handlePrint = () => {
    window.print();
  };

  // Net Balance calculation
  const debtNum = parseFloat(account?.debtBalance || "0");
  const recNum = parseFloat(account?.receivableBalance || "0");
  const netDiff = debtNum - recNum;

  return (
    <div className="supplier-details-page">
      <PageHeader
        title={supplier.isArchived ? `المورد: ${supplier.name} (مؤرشف)` : `المورد: ${supplier.name}`}
        breadcrumbs={["الموردين", supplier.name]}
        icon={Truck}
        actions={
          <button
            type="button"
            className="btn-secondary-sharp"
            onClick={() => navigate("/admin/suppliers")}
            style={{
              height: "34px",
              padding: "0 12px",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              background: "#FFFFFF",
              border: "1px solid #DFD2C5",
              color: "#35271F",
              fontSize: "13px",
              fontWeight: 700,
              cursor: "pointer"
            }}
          >
            <ArrowRight size={15} />
            <span>رجوع لقائمة الموردين</span>
          </button>
        }
      />

      {/* Sharp Toast Notification Pill (ISSUE-28) */}
      {toastMessage && (
        <div className="sharp-toast-notification" role="status" aria-live="polite">
          <Check size={16} />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Main 2-Column Split Workspace (ISSUE-19) */}
      <div className="supplier-split-workspace">
        {/* RIGHT COLUMN: Supplier Profile, Balances & Materials (320px) */}
        <aside className="supplier-sidebar-panel">
          <div className="supplier-profile-card">
            <div className="profile-card-header">
              <div className="profile-card-title">
                <Building2 size={17} />
                <span>ملف المورد</span>
              </div>
              <span className={`supplier-badge-status ${supplier.isArchived ? "status-archived" : "status-active"}`}>
                {supplier.isArchived ? "مؤرشف" : "نشط"}
              </span>
            </div>

            {isEditingProfile ? (
              <div style={{ marginTop: "10px" }}>
                <SupplierEditor
                  supplier={supplier}
                  canUpdate={canUpdate}
                  onSaved={() => {
                    setIsEditingProfile(false);
                    if (searchParams.get("edit")) setSearchParams({}, { replace: true });
                    refetchAll();
                    showToast("تم تحديث بيانات المورد");
                  }}
                  onReload={refetchAll}
                />
                <button
                  type="button"
                  style={{
                    marginTop: "8px",
                    width: "100%",
                    height: "30px",
                    border: "1px solid #EDE3DA",
                    background: "#FAFAFA",
                    cursor: "pointer",
                    fontFamily: "inherit",
                    fontSize: "12px"
                  }}
                  onClick={() => setIsEditingProfile(false)}
                >
                  إلغاء التعديل
                </button>
              </div>
            ) : (
              <div className="profile-meta-list">
                <div className="profile-meta-item">
                  <span className="meta-label">الاسم:</span>
                  <span className="meta-value">{supplier.name}</span>
                </div>
                <div className="profile-meta-item">
                  <span className="meta-label">المسؤول:</span>
                  <span className="meta-value">{supplier.contactPerson || "—"}</span>
                </div>
                <div className="profile-meta-item">
                  <span className="meta-label">المدينة:</span>
                  <span className="meta-value">{supplier.city || "—"}</span>
                </div>
                <div className="profile-meta-item">
                  <span className="meta-label">رقم الهاتف:</span>
                  <div className="phone-interactive-row">
                    <span className="phone-val">{supplier.phone || "—"}</span>
                    {supplier.phone && (
                      <>
                        <button
                          type="button"
                          className="btn-icon-mini"
                          onClick={handleCopyPhone}
                          title="نسخ رقم الهاتف"
                          aria-label="نسخ رقم الهاتف"
                        >
                          {copiedPhone ? <Check size={12} color="#1E6B34" /> : <Copy size={12} />}
                        </button>
                        <button
                          type="button"
                          className="btn-icon-mini whatsapp"
                          onClick={handleOpenWhatsApp}
                          title="محادثة واتساب سريعة"
                          aria-label="محادثة واتساب"
                        >
                          <MessageCircle size={12} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {!isEditingProfile && (
              <div style={{ display: "flex", gap: "6px", marginTop: "12px" }}>
                {canUpdate && (
                  <button
                    type="button"
                    style={{
                      flex: 1,
                      height: "32px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "6px",
                      background: "#FAFAFA",
                      border: "1px solid #EDE3DA",
                      borderRadius: "0px",
                      cursor: "pointer",
                      fontSize: "12px",
                      fontWeight: 600,
                      color: "#2B211B"
                    }}
                    onClick={() => setIsEditingProfile(true)}
                  >
                    <Pencil size={13} />
                    <span>تعديل البيانات</span>
                  </button>
                )}
                <button
                  type="button"
                  style={{
                    height: "32px",
                    padding: "0 10px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: "#FAFAFA",
                    border: "1px solid #EDE3DA",
                    borderRadius: "0px",
                    cursor: "pointer",
                    fontSize: "12px",
                    color: "#6B3F1D"
                  }}
                  onClick={() => navigate("/admin/suppliers")}
                  title="رجوع لقائمة الموردين"
                >
                  <ArrowRight size={14} />
                </button>
              </div>
            )}

            {/* Quick Balances Widget in Sidebar */}
            <div className="sidebar-balances-box" style={{ marginTop: "16px" }}>
              <div className="balance-item debt">
                <span className="balance-label" style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                  <TrendingDown size={14} color="#9B342E" />
                  <span>علينا (دين للمورد):</span>
                </span>
                <span><Money value={account?.debtBalance ?? "0"} /></span>
              </div>
              <div className="balance-item rec">
                <span className="balance-label" style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                  <TrendingUp size={14} color="#26713A" />
                  <span>لنا (مستحق عند المورد):</span>
                </span>
                <span><Money value={account?.receivableBalance ?? "0"} /></span>
              </div>
              <div className="balance-item net">
                <span className="balance-label" style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                  <Scale size={14} />
                  <span>صافي الحساب:</span>
                </span>
                <span style={{
                  color: netDiff > 0 ? "#9B342E" : netDiff < 0 ? "#26713A" : "#2B211B",
                  fontSize: "14px"
                }}>
                  {netDiff > 0 ? `علينا ` : netDiff < 0 ? `لنا ` : ""}
                  <Money value={Math.abs(netDiff).toFixed(2)} />
                </span>
              </div>
            </div>

            {/* Lifecycle actions (Archive / Unarchive / Delete) */}
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              {canUpdate && (
                supplier.isArchived ? (
                  <ConfirmAction
                    pending={unarchiveMutation.isPending}
                    title="إلغاء أرشفة المورد"
                    message={`هل تريد إعادة تفعيل المورد «${supplier.name}» وإتاحته في النظام؟`}
                    confirmLabel="إلغاء الأرشفة"
                    onConfirm={() => unarchiveMutation.mutateAsync({ expectedVersion: supplier.version })}
                    style={{
                      width: "100%",
                      height: "30px",
                      background: "#EBF7EE",
                      color: "#1E6B34",
                      border: "1px solid #C3E6CB",
                      borderRadius: "0px",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "6px",
                      fontSize: "12px",
                      fontWeight: 600
                    }}
                  >
                    <RotateCcw size={14} /> تفعيل المورد
                  </ConfirmAction>
                ) : (
                  <ConfirmAction
                    pending={archiveMutation.isPending}
                    title="أرشفة المورد"
                    message={`سيتم أرشفة المورد «${supplier.name}» واستبعاده من شاشات الإدخال النشطة مع حفظ كافة معاملاته القديمة.`}
                    confirmLabel="أرشفة المورد"
                    onConfirm={() => archiveMutation.mutateAsync({ expectedVersion: supplier.version })}
                    style={{
                      width: "100%",
                      height: "30px",
                      background: "#FAFAFA",
                      color: "#8B7B6B",
                      border: "1px solid #EDE3DA",
                      borderRadius: "0px",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "6px",
                      fontSize: "12px"
                    }}
                  >
                    <Archive size={14} /> أرشفة المورد
                  </ConfirmAction>
                )
              )}
              {canDeleteSupplier && (
                <ConfirmAction
                  danger
                  pending={removeSupplier.isPending}
                  title="حذف المورد نهائيًا"
                  message="لن يتم الحذف إذا كان المورد مرتبطًا بأي مادة أو فاتورة أو قيد مالي."
                  confirmLabel="حذف المورد"
                  onConfirm={() => removeSupplier.mutateAsync({ expectedVersion: supplier.version })}
                  style={{
                    width: "100%",
                    height: "30px",
                    background: "#FDF5F5",
                    color: "#9B342E",
                    border: "1px solid #F5C6CB",
                    borderRadius: "0px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "6px",
                    fontSize: "12px"
                  }}
                >
                  <Trash2 size={14} /> حذف نهائي
                </ConfirmAction>
              )}
              {(removeSupplier.isError || archiveMutation.isError || unarchiveMutation.isError) && (
                <div
                  role="alert"
                  style={{
                    color: "#9B342E",
                    background: "#FDF5F5",
                    border: "1px solid #F5C6CB",
                    padding: "6px 8px",
                    fontSize: "12px",
                    fontWeight: 600,
                    marginTop: "4px"
                  }}
                >
                  {removeSupplier.error?.message || archiveMutation.error?.message || unarchiveMutation.error?.message}
                </div>
              )}
            </div>
          </div>

          {/* Sharp Materials Chips (ISSUE-19) */}
          <div className="materials-chips-card">
            <div className="materials-chips-header">
              <Package size={15} />
              <span>المواد الخام المرتبطة ({materials.length})</span>
            </div>
            <div className="chips-container">
              {materials.length > 0 ? (
                materials.map((m) => (
                  <div key={m.id} className="sharp-chip">
                    <span className="chip-name">{m.name}</span>
                    <span className="chip-code">RM-{m.id.slice(-4)}</span>
                  </div>
                ))
              ) : (
                <span style={{ fontSize: "12px", color: "#8B7B6B" }}>لا توجد مواد خام مرتبطة</span>
              )}
            </div>
          </div>
        </aside>

        {/* LEFT COLUMN: Main Ledger & Quick Transaction Ribbon (1fr) */}
        <section className="supplier-main-workspace">
          {/* Quick Transaction High-Density Ribbon */}
          <QuickEntryRibbon
            supplierId={supplier.id}
            accountVersion={accountVersion}
            canWrite={canWrite && !supplier.isArchived}
            onSaved={refetchAll}
            onReload={refetchAll}
            setToast={showToast}
          />

          {/* Ledger Table Card */}
          <div className="ledger-table-card">
            <div className="ledger-card-header">
              <div className="ledger-card-title">
                <Receipt size={17} />
                <span>كشف الحساب وسجل القيود</span>
              </div>
              <span style={{ fontSize: "12px", color: "#8B7B6B" }}>
                {ledger.data?.pageMeta?.total ? `${ledger.data.pageMeta.total} معاملة مسجلة` : "0 معاملة"}
              </span>
            </div>

            {/* Filter Toolbar & Print Action (ISSUE-15, ISSUE-25, ISSUE-26) */}
            <div className="ledger-filter-toolbar">
              <div className="filter-group-inline">
                <Filter size={14} color="#8B7B6B" />
                <select
                  className="filter-select"
                  value={kindFilter}
                  onChange={(e) => {
                    setKindFilter(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="">جميع أنواع الحركات</option>
                  <option value="DEBT">ديون فقط</option>
                  <option value="DEBT_PAYMENT">سداد ديون فقط</option>
                  <option value="RECEIVABLE">مستحقات فقط</option>
                  <option value="RECEIVABLE_COLLECTION">تحصيل مستحقات فقط</option>
                </select>
                <input
                  type="date"
                  className="filter-date-input"
                  title="من تاريخ"
                  value={fromDate}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    setPage(1);
                  }}
                />
                <span style={{ color: "#8B7B6B", fontSize: "11px" }}>إلى</span>
                <input
                  type="date"
                  className="filter-date-input"
                  title="إلى تاريخ"
                  value={toDate}
                  onChange={(e) => {
                    setToDate(e.target.value);
                    setPage(1);
                  }}
                />
                {(kindFilter || fromDate || toDate) && (
                  <button
                    type="button"
                    style={{
                      height: "32px",
                      background: "transparent",
                      border: "1px dashed #EDE3DA",
                      color: "#9B342E",
                      cursor: "pointer",
                      padding: "0 8px",
                      fontSize: "11.5px"
                    }}
                    onClick={() => {
                      setKindFilter("");
                      setFromDate("");
                      setToDate("");
                      setPage(1);
                    }}
                  >
                    إعادة ضبط
                  </button>
                )}
              </div>

              <div className="filter-group-inline">
                {/* Flexible limit selector (10, 25, 50, 100) (ISSUE-15) */}
                <span style={{ fontSize: "11.5px", color: "#8B7B6B" }}>عرض:</span>
                <select
                  className="filter-select"
                  value={limit}
                  onChange={(e) => {
                    setLimit(Number(e.target.value));
                    setPage(1);
                  }}
                >
                  <option value={10}>10 قيود</option>
                  <option value={25}>25 قيد</option>
                  <option value={50}>50 قيد</option>
                  <option value={100}>100 قيد</option>
                </select>

                <button
                  type="button"
                  className="btn-print-ledger"
                  onClick={handlePrint}
                  title="طباعة كشف الحساب الرسمي"
                >
                  <Printer size={14} />
                  <span>طباعة الكشف</span>
                </button>
              </div>
            </div>

            {isInvalidDateRange && (
              <div role="alert" style={{ color: "#9B342E", background: "#FDF5F5", border: "1px solid #F5C6CB", padding: "8px 12px", fontSize: "12px", fontWeight: 600, marginBottom: "10px" }}>
                تاريخ البداية لا يمكن أن يكون بعد تاريخ النهاية — عدّل نطاق التاريخ لتطبيق الفلتر.
              </div>
            )}

            <AsyncState
              loading={ledger.isLoading}
              error={ledger.error}
              onRetry={ledger.refetch}
              empty={!ledger.isLoading && entries.length === 0}
              emptyText="لا توجد حركات مالية مطابقة للفلاتر المحددة."
            >
              <div className="supplier-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: "130px" }}>نوع القيد</th>
                      <th style={{ width: "110px" }}>المبلغ</th>
                      <th style={{ width: "120px" }}>الدين بعده</th>
                      <th style={{ width: "120px" }}>المستحق بعده</th>
                      <th style={{ width: "110px" }}>التاريخ</th>
                      <th>البيان / المسؤول</th>
                      <th style={{ width: "80px", textAlign: "center" }}>إجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((entry) => (
                      <EntryRow
                        key={entry.id}
                        entry={entry}
                        accountVersion={Number(ledger.data?.account?.version ?? accountVersion)}
                        canWrite={canWrite && !supplier.isArchived}
                        canDelete={canWrite && !supplier.isArchived}
                        onReload={refetchAll}
                        setToast={showToast}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </AsyncState>

            <ServerPagination
              meta={ledger.data?.pageMeta}
              onPageChange={setPage}
              disabled={ledger.isFetching}
              label="قيد"
            />
          </div>
        </section>
      </div>
    </div>
  );
}
