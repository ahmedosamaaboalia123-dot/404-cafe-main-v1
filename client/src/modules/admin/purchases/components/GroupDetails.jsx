import { useCallback, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, RotateCcw } from "lucide-react";
import { AsyncState, ConfirmAction, ConflictDialog, Money, PrintDocument } from "@/shared/components";
import { useAuthStore } from "@/store/authStore";
import { can } from "@/modules/auth/permissions/permission";
import { isConflict } from "@/api/apiError";
import { usePurchaseGroupDetails } from "../hooks/purchase.queries";
import {
  useDeletePurchaseGroup,
  useRegisterManyPurchaseItems,
  useRegisterPurchaseItem,
  useSplitPurchaseGroup,
  useUpdatePurchaseGroup,
} from "../hooks/purchase.mutations";
import { purchasesApi } from "../api/purchases.api";
import { toPurchasePrintData } from "../adapters/purchase.adapter";
import {
  deleteGroupSchema,
  firstPurchaseFormError,
  registerItemSchema,
  registerManySchema,
  splitGroupSchema,
  updateGroupSchema,
} from "../schemas/purchase.schema";
import { GroupLinesEditor } from "./CreateGroupForm";
import "./GroupDetails.css";

const todayISO = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return date.toLocaleDateString("ar-EG");
};

const batchText = (item) => {
  if (item.batchId) return `دفعة ${String(item.batchId).slice(-6)}`;
  if (item.movementId) return `حركة ${String(item.movementId).slice(-6)}`;
  return "—";
};

function renderPurchaseSheet(data = {}) {
  const rows = data.items || [];
  return (
    <div className="purchase-print-sheet" dir="rtl">
      <div className="grn-header">
        <div>
          <h2>مقهى 404 — إذن استلام بضاعة (GRN)</h2>
          <p>Goods Received Note / مستند تسليم وفحص المشتريات والمخازن</p>
        </div>
        <div style={{ textAlign: "left", fontSize: "12px", direction: "ltr" }}>
          <strong>Doc Ref:</strong> {data.number || "DRAFT"}<br />
          <strong>Date:</strong> {new Date().toLocaleDateString("en-CA")}
        </div>
      </div>

      <div className="grn-meta-grid">
        <div><strong>رقم المستند:</strong> {data.number || "—"}</div>
        <div><strong>المورد:</strong> {data.supplier?.name || "غير محدد"}</div>
        <div><strong>حالة المستند:</strong> {data.statusLabel || "مسودة"}</div>
        <div><strong>تاريخ الفاتورة:</strong> {formatDate(data.dates?.invoiceDate || data.invoiceDate || new Date())}</div>
        <div><strong>رقم فاتورة المورد:</strong> {data.supplierInvoiceRef || "—"}</div>
        <div><strong>إجمالي القيمة:</strong> {data.totals?.subtotal != null ? <Money value={data.totals.subtotal} /> : "—"}</div>
      </div>

      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>اسم المادة / الصنف</th>
            <th>الكمية المستلمة</th>
            <th>سعر الوحدة</th>
            <th>الإجمالي</th>
            <th>تاريخ الصلاحية</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan="6">لا توجد بنود مسجلة في هذا المستند</td>
            </tr>
          )}
          {rows.map((item, idx) => (
            <tr key={item.id}>
              <td>{idx + 1}</td>
              <td style={{ textAlign: "right" }}>{item.material?.name || "—"}</td>
              <td>{item.quantityLarge}</td>
              <td>
                <Money value={item.largeUnitPrice} />
              </td>
              <td>
                <Money value={item.lineTotal} />
              </td>
              <td>{formatDate(item.expiryOn)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {data.totals && (
        <div style={{ display: "flex", justifyContent: "flex-end", fontSize: "14px", fontWeight: "bold", margin: "12px 0" }}>
          <span>الإجمالي النهائي: <Money value={data.totals.subtotal} /></span>
        </div>
      )}

      <div className="grn-signatures">
        <div className="grn-signature-box">
          <span>أمين المخزن / مسؤول الاستلام</span>
          <br /><br />
          <span>الاسم والتوقيع: ............................</span>
        </div>
        <div className="grn-signature-box">
          <span>المستلم / الباريستا المسئول</span>
          <br /><br />
          <span>الاسم والتوقيع: ............................</span>
        </div>
      </div>
    </div>
  );
}

function RegisterCells({ item, draft, disabled, onDraftChange }) {
  const [hasExpiry, setHasExpiry] = useState(Boolean(draft.expiryOn));

  return (
    <>
      <td>
        <input
          className="purchase-input purchase-input--sm"
          type="date"
          aria-label={`تاريخ الاستلام للبند ${item.material?.name || ""}`}
          value={draft.receivedOn}
          disabled={disabled}
          onChange={(event) => onDraftChange({ receivedOn: event.target.value })}
        />
      </td>
      <td>
        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          <label style={{ fontSize: "0.75rem", display: "flex", alignItems: "center", gap: "4px", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={hasExpiry}
              disabled={disabled}
              onChange={(e) => {
                const checked = e.target.checked;
                setHasExpiry(checked);
                if (!checked) {
                  onDraftChange({ expiryOn: "" });
                }
              }}
            />
            <span>ذو صلاحية؟</span>
          </label>
          {hasExpiry && (
            <input
              className="purchase-input purchase-input--sm"
              type="date"
              aria-label={`تاريخ الصلاحية للبند ${item.material?.name || ""}`}
              value={draft.expiryOn}
              disabled={disabled}
              onChange={(event) => onDraftChange({ expiryOn: event.target.value })}
            />
          )}
          {!hasExpiry && <span style={{ fontSize: "0.75rem", color: "#6b7280" }}>بدون صلاحية</span>}
        </div>
      </td>
    </>
  );
}

export default function GroupDetails({ groupId, onBack }) {
  const navigate = useNavigate();
  const permissions = useAuthStore((state) => state.permissions);
  const canRegister = can(permissions, "purchases.register");
  const canManage = can(permissions, "purchases.manage");
  const canCreateReturn = can(permissions, "purchase-returns.create");

  const details = usePurchaseGroupDetails(groupId);
  const group = details.data?.group || null;
  const items = details.data?.items || [];
  const invoices = details.data?.supplierInvoices || [];

  const [drafts, setDrafts] = useState({});
  const [registerError, setRegisterError] = useState("");
  const [postAsDebt, setPostAsDebt] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState("CREDIT");
  const [paidAmount, setPaidAmount] = useState("");
  const [editing, setEditing] = useState(false);
  const [editLines, setEditLines] = useState([]);
  const [editDate, setEditDate] = useState("");
  const [editError, setEditError] = useState("");

  const refetchDetails = useCallback(() => details.refetch(), [details]);
  const draftOf = useCallback((item) => drafts[item.id] || { receivedOn: item.receivedOn || todayISO(), expiryOn: item.expiryOn || "" }, [drafts]);
  const setDraft = useCallback((itemId, patch) =>
    setDrafts((current) => ({ ...current, [itemId]: { ...(current[itemId] || { receivedOn: todayISO(), expiryOn: "" }), ...patch } })), []);

  const registerOne = useRegisterPurchaseItem(groupId, { onSuccess: refetchDetails });
  const registerMany = useRegisterManyPurchaseItems(groupId, { onSuccess: refetchDetails });
  const split = useSplitPurchaseGroup(groupId, { onSuccess: refetchDetails });
  const update = useUpdatePurchaseGroup(groupId, {
    onSuccess: () => {
      setEditing(false);
      refetchDetails();
    },
  });
  const remove = useDeletePurchaseGroup(groupId, {
    onSuccess: () => {
      onBack?.();
    },
  });

  const pendingItems = items.filter((item) => item.status === "PENDING");
  const hasRegisteredItems = items.some((item) => item.status === "REGISTERED");
  const canSplit = group && (group.status === "DRAFT" || group.status === "SPLIT");
  const canEdit = group && (group.status === "DRAFT" || group.status === "SPLIT") && !hasRegisteredItems;
  const canDelete = group && group.status === "DRAFT";

  const buildSettlementPayload = () => {
    if (!postAsDebt) return {};
    const cleanPaid = String(paidAmount || "").trim();
    return {
      postAsDebt: true,
      paymentMethod,
      ...(paymentMethod !== "CREDIT" && cleanPaid ? { paidAmount: cleanPaid } : {}),
    };
  };

  const handleRegisterOne = async (item) => {
    const draft = draftOf(item);
    setRegisterError("");
    if (postAsDebt && paymentMethod !== "CREDIT" && (!String(paidAmount || "").trim() || Number(paidAmount) <= 0)) {
      setRegisterError("أدخل المبلغ المسدد لطريقة الدفع المختارة أو اختر آجل بالكامل");
      return;
    }
    const settlementPayload = buildSettlementPayload();
    const parsed = registerItemSchema.safeParse({
      receivedOn: draft.receivedOn,
      expiryOn: draft.expiryOn || undefined,
      hasExpiry: Boolean(draft.expiryOn),
      expectedVersion: item.version,
      ...settlementPayload,
    });
    if (!parsed.success) {
      setRegisterError(firstPurchaseFormError(parsed));
      return;
    }
    try {
      await registerOne.mutateAsync({
        purchaseItemId: String(item.id),
        receivedOn: parsed.data.receivedOn,
        expiryOn: parsed.data.expiryOn || null,
        hasExpiry: parsed.data.hasExpiry,
        expectedVersion: item.version,
        ...settlementPayload,
      });
    } catch {
      // Handled cleanly via registerOne.error & ConflictDialog
    }
  };

  const handleRegisterAll = async () => {
    setRegisterError("");
    if (!group || pendingItems.length === 0) return;
    if (postAsDebt && paymentMethod !== "CREDIT" && (!String(paidAmount || "").trim() || Number(paidAmount) <= 0)) {
      setRegisterError("أدخل المبلغ المسدد لطريقة الدفع المختارة أو اختر آجل بالكامل");
      return;
    }
    const settlementPayload = buildSettlementPayload();
    const parsed = registerManySchema.safeParse({
      expectedVersion: group.version,
      ...settlementPayload,
      items: pendingItems.map((item) => {
        const draft = draftOf(item);
        return {
          purchaseItemId: String(item.id),
          receivedOn: draft.receivedOn,
          expiryOn: draft.expiryOn || undefined,
          hasExpiry: Boolean(draft.expiryOn),
          expectedItemVersion: item.version,
        };
      }),
    });
    if (!parsed.success) {
      setRegisterError(firstPurchaseFormError(parsed));
      return;
    }
    try {
      await registerMany.mutateAsync(parsed.data);
    } catch {
      // Handled cleanly via registerMany.error & ConflictDialog
    }
  };

  const handleSplit = () => {
    if (!group) return Promise.resolve();
    const parsed = splitGroupSchema.safeParse({ expectedVersion: group.version });
    if (!parsed.success) return Promise.resolve();
    return split.mutateAsync(parsed.data);
  };

  const startEditing = () => {
    setEditError("");
    update.resetAttempt();
    setEditDate(group?.invoiceDate ? String(group.invoiceDate).slice(0, 10) : "");
    setEditLines(
      items.map((item) => ({
        key: String(item.id),
        materialId: item.material?.id || item.materialId || "",
        materialName: item.material?.name || "",
        quantityLarge: item.quantityLarge ?? "",
        largeUnitPrice: item.largeUnitPrice ?? "",
        unitHint: item.unit?.name || "",
        priceHint: null,
      })),
    );
    setEditing(true);
  };

  const handleUpdate = (event) => {
    event.preventDefault();
    if (!group) return;
    update.resetAttempt();
    setEditError("");
    if (editLines.some((item) => !item.materialId)) {
      setEditError("اختر المادة لكل بند من نتائج البحث");
      return;
    }
    const parsed = updateGroupSchema.safeParse({
      items: editLines.map((item) => ({
        materialId: item.materialId,
        quantityLarge: item.quantityLarge,
        largeUnitPrice: item.largeUnitPrice,
      })),
      ...(editDate ? { invoiceDate: editDate } : {}),
      expectedVersion: group.version,
    });
    if (!parsed.success) {
      setEditError(firstPurchaseFormError(parsed));
      return;
    }
    update.mutate(parsed.data);
  };

  const handleDelete = () => {
    if (!group) return Promise.resolve();
    const parsed = deleteGroupSchema.safeParse({ expectedVersion: group.version });
    if (!parsed.success) return Promise.resolve();
    return remove.mutateAsync(parsed.data);
  };

  return (
    <div className="purchase-details">
      <button type="button" className="purchase-back-btn" onClick={() => onBack?.()}>
        <ArrowRight size={17} />
        <span>رجوع للمجموعات</span>
      </button>
      <AsyncState
        loading={false}
        error={details.error}
        onRetry={refetchDetails}
        empty={!details.isLoading && !group}
        emptyText="تعذر تحميل تفاصيل المجموعة"
      >
        {details.isLoading ? (
          /* PUR-U08: 0-CLS Structural Skeleton for Group Details */
          <div role="status" aria-label="جاري تحميل تفاصيل المجموعة" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <section className="purchase-details__card">
              <div style={{ width: "180px", height: "20px", background: "var(--border-color, #ede3da)", opacity: 0.7 }} />
              <div className="purchase-details__meta">
                {[1, 2, 3].map((idx) => (
                  <div key={idx} style={{ height: "54px", background: "var(--bg-input, #fdfbf7)", border: "1px solid var(--border-color, #f3ece5)" }} />
                ))}
              </div>
            </section>
            <section className="purchase-details__card">
              <div style={{ width: "120px", height: "18px", background: "var(--border-color, #ede3da)", opacity: 0.7 }} />
              <div style={{ height: "180px", background: "var(--bg-input, #fdfbf7)", border: "1px solid var(--border-color, #f3ece5)" }} />
            </section>
          </div>
        ) : group && (
          <div className="purchase-details-split-workspace">
            {/* Sidebar Profile Panel (Right Column) */}
            <aside className="purchase-details-sidebar">
              <section className="purchase-details-sidebar-card" aria-label="بيانات المجموعة">
                <header>
                  <h2>مجموعة {group.groupNo || "—"}</h2>
                  <span className={`purchase-status purchase-status--${group.status}`}>{group.statusLabel}</span>
                </header>

                <dl className="purchase-details-sidebar-meta">
                  <div>
                    <dt>تاريخ الفاتورة</dt>
                    <dd>{formatDate(group.invoiceDate)}</dd>
                  </div>
                  <div>
                    <dt>البنود (مسجل / كلي)</dt>
                    <dd>
                      {group.registeredCount} / {group.itemCount}
                    </dd>
                  </div>
                  <div>
                    <dt>الإجمالي التقديري</dt>
                    <dd>
                      <Money value={details.data?.totals?.subtotal ?? group.subtotal} />
                    </dd>
                  </div>
                </dl>

                <div className="purchase-details__print" style={{ width: "100%", marginTop: "6px" }}>
                  <PrintDocument
                    title={`طباعة مجموعة ${group.groupNo || ""}`}
                    buttonLabel="طباعة المستند (GRN)"
                    loadPrintData={async () => toPurchasePrintData(await purchasesApi.groupPrintData(group.id))}
                    render={renderPurchaseSheet}
                  />
                </div>
              </section>

              {canManage && (
                <section className="purchase-details-sidebar-card" aria-label="إجراءات المجموعة">
                  <header>
                    <h2>إجراءات التحكم</h2>
                  </header>
                  <div className="purchase-details__actions">
                    {canSplit && (
                      <ConfirmAction
                        title="تقسيم المجموعة حسب المورد"
                        message={`سيتم تجميع وتقسيم بنود المجموعة (${items.length} بند) بإجمالي ${group.subtotal || 0} ج.م إلى فواتير موردين مستقلة جاهزة للاستلام المخزني.`}
                        confirmLabel="تأكيد التقسيم"
                        pending={split.isPending}
                        onConfirm={handleSplit}
                      >
                        تقسيم حسب المورد
                      </ConfirmAction>
                    )}
                    {canEdit && !editing && (
                      <button type="button" className="purchase-secondary-btn" onClick={startEditing}>
                        تعديل البنود
                      </button>
                    )}
                    {canDelete && (
                      <ConfirmAction
                        danger
                        title="حذف المجموعة"
                        message={`سيتم حذف المجموعة ${group.groupNo || ""} نهائيًا. لا يمكن حذف إلا مجموعة بحالة مسودة.`}
                        confirmLabel="حذف"
                        pending={remove.isPending}
                        onConfirm={handleDelete}
                      >
                        حذف المجموعة
                      </ConfirmAction>
                    )}
                  </div>
                  {((split.isError && !isConflict(split.error)) || (remove.isError && !isConflict(remove.error))) && (
                    <p className="purchase-form-error" role="alert">
                      {split.error?.message || remove.error?.message}
                    </p>
                  )}
                </section>
              )}
            </aside>

            {/* Main Content Column */}
            <div className="purchase-details-main">
              {/* Lifecycle Progress Bar */}
              <div className="purchase-timeline">
                {[
                  { key: "DRAFT", label: "مسودة", done: true },
                  { key: "SPLIT", label: "تقسيم الموردين", done: group.status !== "DRAFT" },
                  { key: "PARTIAL", label: "بدء الاستلام", done: group.registeredCount > 0 },
                  { key: "REGISTERED", label: "اكتمال التوريد", done: group.status === "REGISTERED" }
                ].map((step, idx) => (
                  <div key={step.key} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "4px", zIndex: 1, flex: 1 }}>
                    <div style={{
                      width: "22px",
                      height: "22px",
                      background: step.done ? "var(--primary-color, #8b5a2b)" : "var(--border-color, #d1d5db)",
                      color: "#ffffff",
                      fontSize: "11px",
                      fontWeight: "bold",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center"
                    }}>
                      {step.done ? "✓" : idx + 1}
                    </div>
                    <span style={{ fontSize: "11px", fontWeight: step.done ? 700 : 500, color: step.done ? "var(--text-primary, #111827)" : "var(--text-secondary, #6b7280)" }}>
                      {step.label}
                    </span>
                  </div>
                ))}
              </div>

              {/* Items Card */}
              <section className="purchase-details__card" aria-label="بنود المجموعة">
                <header>
                  <h2>بنود التوريد والمخزون</h2>
                  {canRegister && pendingItems.length > 0 && (
                    <button
                      type="button"
                      className="purchase-primary-btn purchase-primary-btn--sm"
                      disabled={registerMany.isPending || registerOne.isPending}
                      onClick={handleRegisterAll}
                    >
                      {registerMany.isPending ? "جاري التسجيل..." : "تسجيل كل البنود المعلقة"}
                    </button>
                  )}
                </header>

                {canRegister && pendingItems.length > 0 && (
                  <div className="purchase-settlement-bar">
                    <label style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: 700, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={postAsDebt}
                        onChange={(e) => setPostAsDebt(e.target.checked)}
                      />
                      <span>ترحيل الفاتورة لحساب المورد وتسوية السداد عند اكتمال الاستلام</span>
                    </label>
                    {postAsDebt && (
                      <>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <label htmlFor="purchase-settlement-method" style={{ fontWeight: 600 }}>طريقة التسوية:</label>
                          <select
                            id="purchase-settlement-method"
                            className="purchase-input purchase-input--sm"
                            style={{ minWidth: "155px" }}
                            value={paymentMethod}
                            onChange={(e) => {
                              const nextMethod = e.target.value;
                              setPaymentMethod(nextMethod);
                              if (nextMethod !== "CREDIT" && !paidAmount && group?.subtotal) {
                                setPaidAmount(String(group.subtotal));
                              }
                            }}
                          >
                            <option value="CREDIT">آجل بالكامل (ذمم موردين)</option>
                            <option value="CASH">نقدي من الدرج (Cash Drawer)</option>
                            <option value="BANK_TRANSFER">تحويل بنكي (Bank Transfer)</option>
                            <option value="INSTAPAY">إنستا باي (InstaPay)</option>
                            <option value="WALLET">محفظة إلكترونية (Wallet)</option>
                          </select>
                        </div>
                        {paymentMethod !== "CREDIT" && (
                          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                            <label htmlFor="purchase-settlement-paid" style={{ fontWeight: 600 }}>المبلغ المسدد:</label>
                            <input
                              id="purchase-settlement-paid"
                              type="text"
                              inputMode="decimal"
                              className="purchase-input purchase-input--sm"
                              style={{ width: "110px" }}
                              placeholder="0.00"
                              value={paidAmount}
                              onChange={(e) => setPaidAmount(e.target.value)}
                            />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {(registerError || (registerOne.isError && !isConflict(registerOne.error)) || (registerMany.isError && !isConflict(registerMany.error))) && (
                  <p className="purchase-form-error" role="alert">
                    {registerError || registerOne.error?.message || registerMany.error?.message}
                  </p>
                )}

                <div className="table-responsive">
                  <table className="purchase-details__table">
                    <thead>
                      <tr>
                        <th>المادة</th>
                        <th>الكمية (كبيرة)</th>
                        <th>سعر الوحدة</th>
                        <th>الإجمالي</th>
                        <th>الحالة</th>
                        <th>تاريخ الاستلام</th>
                        <th>تاريخ الصلاحية</th>
                        <th>الدفعة / التسجيل</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item) =>
                        item.status === "PENDING" ? (
                          <tr key={item.id}>
                            <td style={{ textAlign: "right", fontWeight: 700 }}>{item.material?.name || "—"}</td>
                            <td>{item.quantityLarge}</td>
                            <td>
                              <Money value={item.largeUnitPrice} />
                            </td>
                            <td>
                              <Money value={item.lineTotal} />
                            </td>
                            <td>
                              <span className="purchase-item-status purchase-item-status--pending">
                                {item.statusLabel}
                              </span>
                            </td>
                            <RegisterCells
                              item={item}
                              draft={draftOf(item)}
                              disabled={registerOne.isPending || registerMany.isPending}
                              onDraftChange={(patch) => setDraft(item.id, patch)}
                            />
                            <td>
                              {canRegister ? (
                                <button
                                  type="button"
                                  className="purchase-register-btn"
                                  disabled={registerOne.isPending || registerMany.isPending}
                                  onClick={() => handleRegisterOne(item)}
                                >
                                  تسجيل
                                </button>
                              ) : (
                                <span>—</span>
                              )}
                            </td>
                          </tr>
                        ) : (
                          <tr key={item.id}>
                            <td style={{ textAlign: "right", fontWeight: 700 }}>{item.material?.name || "—"}</td>
                            <td>{item.quantityLarge}</td>
                            <td>
                              <Money value={item.largeUnitPrice} />
                            </td>
                            <td>
                              <Money value={item.lineTotal} />
                            </td>
                            <td>
                              <span className="purchase-item-status purchase-item-status--registered">
                                {item.statusLabel}
                              </span>
                            </td>
                            <td>{formatDate(item.receivedOn)}</td>
                            <td>{formatDate(item.expiryOn)}</td>
                            <td>
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "6px", flexWrap: "wrap" }}>
                                <span>{batchText(item)}</span>
                                {canCreateReturn && item.batchId && (
                                  <button
                                    type="button"
                                    className="purchase-secondary-btn"
                                    style={{ minHeight: "24px", height: "24px", padding: "0 6px", fontSize: "11px", display: "inline-flex", alignItems: "center", gap: "3px" }}
                                    title="إنشاء مرتجع سريع لهذه الدفعة"
                                    onClick={() =>
                                      navigate("/admin/returns", {
                                        state: {
                                          prefilledReturnItem: {
                                            materialId: String(item.material?.id || item.materialId || ""),
                                            materialName: item.material?.name || "",
                                            batchId: String(item.batchId),
                                            quantityLarge: String(item.quantityLarge || "1"),
                                          },
                                        },
                                      })
                                    }
                                  >
                                    <RotateCcw size={11} />
                                    <span>إرجاع</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ),
                      )}
                      {items.length === 0 && (
                        <tr>
                          <td colSpan="8">لا توجد بنود في هذه المجموعة</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Invoices Card */}
              <section className="purchase-details__card" aria-label="فواتير الموردين">
                <header>
                  <h2>فواتير الموردين المرتبطة</h2>
                </header>
                {invoices.length === 0 && <p className="purchase-details__empty">لا توجد فواتير موردين بعد التقسيم.</p>}
                {invoices.map((invoice) => (
                  <article key={invoice.id} className="purchase-invoice-row">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                      <div className="purchase-invoice-row__info">
                        <strong>{invoice.invoiceNo || "—"}</strong>
                        <span>المورد: {invoice.supplier?.name || "—"}</span>
                        <span>
                          البنود: {invoice.registeredCount} / {invoice.itemCount}
                        </span>
                        <span>
                          الإجمالي: <Money value={invoice.subtotal} />
                        </span>
                      </div>
                      <PrintDocument
                        title={`طباعة فاتورة ${invoice.invoiceNo || ""}`}
                        buttonLabel="طباعة الفاتورة"
                        loadPrintData={async () =>
                          toPurchasePrintData(await purchasesApi.invoicePrintData(invoice.id))
                        }
                        render={renderPurchaseSheet}
                      />
                    </div>
                    <div className="supplier-invoice-summary-card" style={{ padding: "8px 12px", fontSize: "12px", display: "flex", gap: "14px", flexWrap: "wrap", alignItems: "center" }}>
                      <span><strong>المورد:</strong> {invoice.supplier?.name || "—"}</span>
                      {invoice.supplier?.phone && <span><strong>الهاتف:</strong> {invoice.supplier.phone}</span>}
                      <span style={{ color: "#2563eb", fontWeight: 600 }}>
                        المطابقة: {invoice.registeredCount === invoice.itemCount ? "تم اعتماد كامل البنود" : "بانتظار استلام باقي البنود"}
                      </span>
                      <span style={{ fontWeight: 700, color: invoice.paymentStatus === "PAID" ? "#15803d" : invoice.paymentStatus === "PARTIALLY_PAID" ? "#b45309" : "#475569" }}>
                        السداد:{" "}
                        {invoice.paymentStatus === "PAID"
                          ? "مسددة بالكامل"
                          : invoice.paymentStatus === "PARTIALLY_PAID"
                            ? `مسددة جزئياً (${invoice.paidAmount} ج.م)`
                            : "آجل / غير مسددة"}
                      </span>
                    </div>
                  </article>
                ))}
              </section>

              {/* Edit Mode Form */}
              {editing && canEdit && (
                <section className="purchase-details__card">
                  <header>
                    <h2>تعديل بنود المجموعة</h2>
                  </header>
                  <form className="purchase-details__edit" onSubmit={handleUpdate}>
                    <div className="create-group-date">
                      <label htmlFor="purchase-edit-invoice-date">تاريخ الفاتورة</label>
                      <input
                        id="purchase-edit-invoice-date"
                        className="purchase-input"
                        type="date"
                        value={editDate}
                        disabled={update.isPending}
                        onChange={(event) => setEditDate(event.target.value)}
                      />
                    </div>
                    <GroupLinesEditor
                      lines={editLines}
                      onLinesChange={setEditLines}
                      idPrefix={`purchase-edit-${group.id}`}
                      disabled={update.isPending}
                    />
                    {(editError || (update.isError && !isConflict(update.error))) && (
                      <p className="purchase-form-error" role="alert">
                        {editError || update.error?.message}
                      </p>
                    )}
                    <div className="purchase-details__edit-actions">
                      <button
                        type="button"
                        className="purchase-secondary-btn"
                        disabled={update.isPending}
                        onClick={() => {
                          update.resetAttempt();
                          setEditing(false);
                          setEditError("");
                        }}
                      >
                        إلغاء
                      </button>
                      <button
                        type="submit"
                        className="purchase-primary-btn purchase-primary-btn--sm"
                        disabled={update.isPending}
                      >
                        {update.isPending ? "جاري الحفظ..." : "حفظ التعديلات"}
                      </button>
                    </div>
                  </form>
                </section>
              )}
            </div>
          </div>
        )}
      </AsyncState>

      <ConflictDialog
        open={registerOne.isError && isConflict(registerOne.error)}
        onClose={registerOne.resetAttempt}
        onReload={async () => {
          registerOne.resetAttempt();
          await refetchDetails();
        }}
        pending={details.isFetching}
      />
      <ConflictDialog
        open={registerMany.isError && isConflict(registerMany.error)}
        onClose={registerMany.resetAttempt}
        onReload={async () => {
          registerMany.resetAttempt();
          await refetchDetails();
        }}
        pending={details.isFetching}
      />
      <ConflictDialog
        open={split.isError && isConflict(split.error)}
        onClose={split.resetAttempt}
        onReload={async () => {
          split.resetAttempt();
          await refetchDetails();
        }}
        pending={details.isFetching}
      />
      <ConflictDialog
        open={update.isError && isConflict(update.error)}
        onClose={update.resetAttempt}
        onReload={async () => {
          update.resetAttempt();
          await refetchDetails();
        }}
        pending={details.isFetching}
      />
      <ConflictDialog
        open={remove.isError && isConflict(remove.error)}
        onClose={remove.resetAttempt}
        onReload={async () => {
          remove.resetAttempt();
          await refetchDetails();
        }}
        pending={details.isFetching}
      />
    </div>
  );
}
