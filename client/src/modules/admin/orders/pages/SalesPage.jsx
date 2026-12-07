import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Coffee,
  Minus,
  Pencil,
  Plus,
  Trash2,
  ShoppingBag,
  UserRound,
  Phone,
  MapPin,
  Search,
  Layers,
  UtensilsCrossed
} from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { useAddSessionItems, useCreateOrder, useOpenTableOrder } from "../hooks/order.mutations";
import { ordersApi } from "../api/orders.api";
import SalesOptionsDialog from "../components/SalesOptionsDialog";
import { getProductCatalog, getProductsForSection } from "../services/adminProductsService";
import { updateTableServiceRequest } from "../services/tableServicesService";
import "../styles/SalesPage.css";

const makeIdempotencyKey = () =>
  globalThis.crypto?.randomUUID?.() ||
  `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

const money = (value) => `${(Number(value) || 0).toFixed(2)} ج.م`;

/**
 * Lines are keyed by the exact variant the cashier picked, so the same drink with
 * a different size, type, or add-on set is a separate line instead of silently
 * merging into the first one.
 */
const lineKey = (selection) =>
  [
    selection.product.id,
    selection.type?.id ?? "-",
    selection.size.id,
    [...selection.addons].map((a) => a.id).sort().join("+") || "-",
    selection.notes || "-",
  ].join("|");

/**
 * `price` is a client-side preview only. The server re-prices the line from
 * `productSizeId` + `addonIds`, so the ids must always be the source of truth.
 */
const buildLine = (selection) => ({
  productId: selection.product.id,
  productName: selection.product.name,
  typeId: selection.type?.id ?? null,
  productSizeId: selection.size.id,
  variant: selection.type?.type || "",
  size: selection.size.name,
  addonIds: selection.addons.map((a) => a.id),
  addonNames: selection.addons.map((a) => a.name),
  notes: selection.notes,
  price:
    (Number(selection.size.sellingPrice) || 0) +
    selection.addons.reduce((sum, a) => sum + (Number(a.price) || 0), 0),
  qty: selection.quantity,
});

export default function SalesPage() {
  const { type, id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const prefillApplied = useRef(false);
  const fromServiceRef = useRef(null);

  const [sections, setSections] = useState([]);
  const [products, setProducts] = useState([]);
  const [activeSection, setActiveSection] = useState(null);
  const [productSearch, setProductSearch] = useState("");
  const [invoice, setInvoice] = useState([]);
  const [customer, setCustomer] = useState({ name: "", phone: "", address: "" });
  const [fulfillmentType, setFulfillmentType] = useState(type === "takeaway" ? "PICKUP" : "DELIVERY");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [picking, setPicking] = useState(null);
  const [pickedDefaults, setPickedDefaults] = useState(null);
  const [editingKey, setEditingKey] = useState(null);
  // Expired-batch warnings returned by the server after deduction. Navigation
  // is deferred until the cashier acknowledges them.
  const [allocationWarnings, setAllocationWarnings] = useState(null);
  const [pendingNav, setPendingNav] = useState(null);

  const isTable = type === "table";
  const [tableContext, setTableContext] = useState(null);
  const tableNumber = tableContext?.table?.tableNumber;
  const createOrder = useCreateOrder();
  const openTableOrder = useOpenTableOrder();
  const addSessionItems = useAddSessionItems();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getProductCatalog()
      .then((catalog) => {
        if (cancelled) return;
        setSections(catalog.categories);
        setProducts(catalog.products);
        setActiveSection({ id: "__all__", name: "كل المنتجات" });
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e.response?.data?.message || e.message);
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!isTable) return;
    ordersApi.table(id).then(async (context) => context.session?.id ? { ...context, ...(await ordersApi.session(context.session.id)) } : context).then(setTableContext).catch((e) => setError(e.response?.data?.error?.messageAr || e.message));
  }, [id, isTable]);

  // Transfer from the table-services screen: prefill the invoice with the
  // guest's cart once, matched by catalog ids (single product source).
  useEffect(() => {
    if (prefillApplied.current || loading || !products.length) return;
    const incoming = location.state?.prefillItems;
    if (!Array.isArray(incoming) || !incoming.length) return;
    prefillApplied.current = true;
    let skipped = 0;
    const lines = [];
    const allSizes = (product) =>
      (product?.variants || []).flatMap((t) => (t.sizes || []).map((s) => ({ type: t, size: s })));
    for (const item of incoming) {
      // Primary: exact id match. Fallback: name match (snapshots frozen
      // before the catalog-ids update carry names only).
      const product =
        products.find((p) => item.productId && String(p.id) === String(item.productId)) ||
        (item.productName ? products.find((p) => p.name === item.productName) : null);
      const sizes = allSizes(product);
      const sizeEntry =
        sizes.find((entry) => item.productSizeId && String(entry.size.id) === String(item.productSizeId)) ||
        (item.sizeName ? sizes.find((entry) => entry.size.name === item.sizeName) : null);
      if (!product || !sizeEntry) { skipped += 1; continue; }
      const wantedAddons = new Set((item.addonIds || []).map(String));
      const addons = (product.addons || []).filter((a) => wantedAddons.has(String(a.id)));
      lines.push({
        key: "",
        ...buildLine({
          product,
          type: sizeEntry.type,
          size: sizeEntry.size,
          addons,
          notes: item.notes || "",
          quantity: Number(item.quantity) || 1,
        }),
      });
    }
    if (lines.length) {
      setInvoice((current) => {
        const next = [...current];
        for (const line of lines) {
          const key = [
            line.productId,
            line.typeId ?? "-",
            line.productSizeId,
            [...(line.addonIds || [])].map(String).sort().join("+") || "-",
            line.notes || "-",
          ].join("|");
          const index = next.findIndex((x) => x.key === key);
          if (index !== -1) next[index] = { ...next[index], qty: next[index].qty + line.qty };
          else next.push({ ...line, key });
        }
        return next;
      });
    }
    if (skipped > 0) setError(`تم نقل ${lines.length} صنف، وتعذر مطابقة ${skipped} صنف مع الكتالوج الحالي.`);
    if (location.state?.fromServiceId) {
      fromServiceRef.current = {
        id: location.state.fromServiceId,
        version: location.state.fromServiceVersion ?? 0,
      };
    }
    navigate(location.pathname, { replace: true, state: {} });
  }, [loading, products, location.state, location.pathname, navigate]);

  const visible = useMemo(() => {
    const base =
      !activeSection || activeSection.id === "__all__"
        ? products
        : getProductsForSection(products, activeSection);
    const query = productSearch.trim().toLowerCase();
    if (!query) return base;
    return (base || []).filter((product) =>
      String(product.name || "").toLowerCase().includes(query)
    );
  }, [products, activeSection, productSearch]);

  const sectionOptions = useMemo(
    () => [{ id: "__all__", name: "كل المنتجات" }, ...sections],
    [sections]
  );

  const openProduct = (product) => {
    setEditingKey(null);
    setPickedDefaults(null);
    setPicking(product);
  };

  const editLine = (line) => {
    const product = products.find((p) => p.id === line.productId);
    if (!product) return;
    // Prefill the dialog with what is already on the line.
    const type = product.variants?.find((t) => t.sizes?.some((s) => s.id === line.productSizeId));
    setEditingKey(line.key);
    setPickedDefaults({
      typeId: type?.id ?? product.variants?.[0]?.id ?? null,
      sizeId: line.productSizeId,
      addonIds: line.addonIds || [],
      quantity: line.qty,
      notes: line.notes || "",
    });
    setPicking(product);
  };

  const confirmSelection = (selection) => {
    const key = lineKey(selection);
    const editing = editingKey;
    const nextLine = { key, ...buildLine(selection) };
    setInvoice((current) => {
      if (editing) {
        // Remove the previous line being edited so changing size/variant/addons never duplicates it.
        const withoutOld = current.filter((x) => x.key !== editing);
        const existingIdx = withoutOld.findIndex((x) => x.key === key);
        if (existingIdx !== -1) {
          return withoutOld.map((x, i) =>
            i === existingIdx ? { ...x, qty: x.qty + nextLine.qty } : x
          );
        }
        return [...withoutOld, nextLine];
      }

      const index = current.findIndex((x) => x.key === key);
      // Identical variant + add-on set: merge the quantity.
      if (index !== -1) {
        return current.map((x, i) => (i === index ? { ...x, qty: x.qty + selection.quantity } : x));
      }
      return [...current, nextLine];
    });
    setPicking(null);
    setEditingKey(null);
  };

  const updateQty = (index, delta) =>
    setInvoice((x) =>
      x.map((v, i) =>
        i === index ? { ...v, qty: Math.max(1, v.qty + delta) } : v
      )
    );

  const removeItem = (index) => setInvoice((x) => x.filter((_, i) => i !== index));

  const total = invoice.reduce((sum, item) => sum + item.price * item.qty, 0);

  const confirm = async () => {
    if (!invoice.length || saving) return;
    if (!isTable && (!customer.name.trim() || !customer.phone.trim() || (fulfillmentType === "DELIVERY" && !customer.address.trim()))) {
      setError("أكمل اسم العميل ورقم الهاتف (والعنوان للتوصيل).");
      return;
    }
    setSaving(true);
    setError("");
    setAllocationWarnings(null);
    setPendingNav(null);
    try {
      const items = invoice.map((line) => ({
        productId: String(line.productId),
        productSizeId: String(line.productSizeId),
        quantity: Number(line.qty) || 1,
        ...(line.addonIds?.length ? { addonIds: line.addonIds.map(String) } : {}),
        ...(line.notes ? { notes: line.notes } : {}),
      }));
      const resolveLinkedService = () => {
        if (!fromServiceRef.current?.id) return;
        const { id: svcId, version } = fromServiceRef.current;
        fromServiceRef.current = null;
        void updateTableServiceRequest(svcId, version, "تم تأكيد الطلب في شاشة البيع", makeIdempotencyKey()).catch(() => {});
      };
      const go = (to) => navigate(to, { replace: true });
      if (isTable) {
        if (tableContext?.session?.id) {
          const result = await addSessionItems.mutateAsync({ sessionId: tableContext.session.id, body: { items, expectedSessionVersion: tableContext.session.version, expectedOrderVersion: tableContext.order.version } });
          resolveLinkedService();
          finishWithWarnings(result, () => go(`/admin/orders/tables/${id}`));
        } else {
          const result = await openTableOrder.mutateAsync({ tableId: id, body: { items, expectedTableVersion: tableContext?.table?.version } });
          resolveLinkedService();
          finishWithWarnings(result, () => go(`/admin/orders/tables/${id}`));
        }
      } else {
        const mode = fulfillmentType === "PICKUP" ? "TAKEAWAY" : fulfillmentType;
        const result = await createOrder.mutateAsync({ fulfillmentType: mode, customer: { name: customer.name.trim(), phone: customer.phone.trim(), ...(mode === "DELIVERY" ? { address: customer.address.trim() } : {}) }, items });
        finishWithWarnings(result, () => go(type === "takeaway" ? "/admin/orders/takeaway" : "/admin/orders/online"));
      }
    } catch (e) {
      setError(e.response?.data?.error?.messageAr || e.response?.data?.message || e.message);
    } finally {
      setSaving(false);
    }
  };

  // The deduction already happened server-side; warnings only pause navigation
  // so the cashier sees which expired batches were consumed from.
  const finishWithWarnings = (result, navigateFn) => {
    const warnings = Array.isArray(result?.warnings) ? result.warnings : [];
    if (!warnings.length) { navigateFn(); return; }
    setAllocationWarnings(warnings);
    setPendingNav(() => navigateFn);
  };

  const pageTitle = isTable
    ? `نقطة البيع — طاولة ${tableNumber ?? "..."}`
    : type === "takeaway"
    ? "نقطة البيع — طلب سفري (تيك أواي)"
    : "نقطة البيع — طلب أونلاين (توصيل)";

  return (
    <div className="sales-page">
      <PageHeader
        title={pageTitle}
        breadcrumbs={["الطلبات", isTable ? `طاولة ${tableNumber ?? id}` : "نقطة البيع"]}
      />

      {error && <p role="alert" className="sales-error">{error}</p>}

      {allocationWarnings?.length > 0 && (
        <div role="alert" className="sales-warning">
          <div className="sales-warning-title">
            <AlertTriangle size={18} />
            <span>تم الخصم من دفعات منتهية الصلاحية</span>
          </div>
          <ul>
            {allocationWarnings.map((warning, index) => (
              <li key={warning.batchId || index}>
                {warning.materialName || "مادة"} — دفعة #{warning.batchNumber || String(warning.batchId || "").slice(-6)} (انتهت {warning.expiryOn || "—"})
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="btn-confirm-invoice"
            onClick={() => {
              setAllocationWarnings(null);
              if (pendingNav) pendingNav();
              setPendingNav(null);
            }}
          >
            فهمت، متابعة
          </button>
        </div>
      )}

      {loading && <p className="sales-loading">جاري تحميل كتالوج الأصناف...</p>}

      <div className="sales-workspace">
        {/* العمود 1 (يمين): شريط الأقسام */}
        <aside className="sales-sections-col" aria-label="أقسام المنيو">
          <div className="sales-col-header">
            <div className="sales-col-header-text">
              <Layers size={15} />
              <span>الأقسام</span>
            </div>
            <span className="sales-count-badge">{sections.length}</span>
          </div>
          <div className="sales-sections-list">
            {sectionOptions.map((section) => {
              const isActive = activeSection?.id === section.id;
              return (
                <button
                  key={section.id || section.name}
                  type="button"
                  className={`sales-section-btn ${isActive ? "active" : ""}`}
                  onClick={() => setActiveSection(section)}
                >
                  <Coffee size={14} className="sales-section-btn__icon" />
                  <span className="sales-section-btn__label">{section.name}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* العمود 2 (وسط): كتالوج المنتجات */}
        <section className="sales-products-col" aria-label="قائمة المنتجات">
          <div className="sales-products-topbar">
            <div className="sales-category-info">
              <h3 className="sales-category-title">
                {activeSection?.name && activeSection.id !== "__all__" ? activeSection.name : "جميع الأصناف"}
              </h3>
              <span className="sales-count-badge">{visible.length} صنف</span>
            </div>
            <div className="sales-search-box">
              <Search size={15} className="sales-search-icon" />
              <input
                placeholder="ابحث باسم المشروب أو المنتج..."
                aria-label="بحث بالاسم"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
              />
              {productSearch && (
                <button
                  type="button"
                  className="sales-search-clear"
                  onClick={() => setProductSearch("")}
                  title="مسح البحث"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          <div className="sales-products-grid">
            {visible.map((product) => (
              <button
                key={product.id}
                type="button"
                className={`sales-product-card ${product.isUnavailable ? "sales-product-card--unavailable" : ""}`}
                disabled={Boolean(product.isUnavailable)}
                style={product.isUnavailable ? { opacity: 0.55, cursor: "not-allowed" } : undefined}
                onClick={() => !product.isUnavailable && openProduct(product)}
              >
                <div className="sales-product-card__header">
                  <div className="sales-product-avatar">
                    <Coffee size={18} />
                  </div>
                  <span className="sales-product-price">
                    {product.isUnavailable ? "نافذ (86)" : product.basePrice != null ? money(product.basePrice) : "حسب الحجم"}
                  </span>
                </div>
                <div className="sales-product-info">
                  <strong className="sales-product-name">{product.name}</strong>
                  <div className="sales-product-pills">
                    {product.sizeCount > 0 ? (
                      <span className="sales-mini-pill sales-mini-pill--size">
                        {product.sizeCount} حجم
                      </span>
                    ) : (
                      <span className="sales-mini-pill sales-mini-pill--standard">قياسي</span>
                    )}
                    {product.hasAddons && (
                      <span className="sales-mini-pill sales-mini-pill--addons">+ إضافات</span>
                    )}
                  </div>
                </div>
              </button>
            ))}
            {!visible.length && !loading && (
              <div className="sales-empty-state">
                <Coffee size={28} />
                <p>لا توجد منتجات مطابقة في هذا القسم</p>
              </div>
            )}
          </div>
        </section>

        {/* العمود 3 (شمال): لوحة الفاتورة الكاملة */}
        <aside className="sales-invoice-panel" aria-label="الفاتورة الحالية">
          <div className="sales-invoice-panel__header">
            <div className="sales-invoice-header-title">
              <ShoppingBag size={17} />
              <span>الفاتورة الحالية</span>
              <span className="sales-count-badge sales-count-badge--gold">{invoice.length}</span>
            </div>
            {isTable ? (
              <span className="sales-mode-pill sales-mode-pill--table">
                <UtensilsCrossed size={12} />
                طاولة {tableNumber ?? id}
              </span>
            ) : (
              <span className="sales-mode-pill sales-mode-pill--counter">
                {fulfillmentType === "PICKUP" ? "🥡 سفري" : "🛵 أونلاين"}
              </span>
            )}
          </div>

          {!isTable && (
            <div className="sales-customer-card">
              <div className="fulfillment-switch" role="group" aria-label="نوع الاستلام">
                <button
                  type="button"
                  className={fulfillmentType === "PICKUP" ? "active" : ""}
                  onClick={() => setFulfillmentType("PICKUP")}
                >
                  🥡 سفري (تيك أواي)
                </button>
                <button
                  type="button"
                  className={fulfillmentType === "DELIVERY" ? "active" : ""}
                  onClick={() => setFulfillmentType("DELIVERY")}
                >
                  🛵 توصيل (أونلاين)
                </button>
              </div>
              <div className="sales-customer-fields">
                <div className="sales-input-group">
                  <label>
                    <UserRound size={12} />
                    <span>اسم العميل</span>
                  </label>
                  <input
                    placeholder="اسم العميل..."
                    value={customer.name}
                    onChange={(e) => setCustomer({ ...customer, name: e.target.value })}
                  />
                </div>
                <div className="sales-input-group">
                  <label>
                    <Phone size={12} />
                    <span>رقم الهاتف</span>
                  </label>
                  <input
                    placeholder="01XXXXXXXXX"
                    value={customer.phone}
                    onChange={(e) => setCustomer({ ...customer, phone: e.target.value })}
                  />
                </div>
                {fulfillmentType === "DELIVERY" && (
                  <div className="sales-input-group sales-input-group--full">
                    <label>
                      <MapPin size={12} />
                      <span>عنوان التوصيل</span>
                    </label>
                    <input
                      placeholder="العنوان التفصيلي للعميل..."
                      value={customer.address}
                      onChange={(e) => setCustomer({ ...customer, address: e.target.value })}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="sales-invoice-body">
            {invoice.length === 0 ? (
              <div className="sales-invoice-empty">
                <div className="sales-invoice-empty-icon">
                  <Coffee size={32} />
                </div>
                <strong>الفاتورة فارغة</strong>
                <span>اضغط على أي صنف من الكتالوج لإضافته للطلب</span>
              </div>
            ) : (
              <div className="sales-invoice-list">
                {invoice.map((item, index) => (
                  <div className="sales-invoice-item" key={item.key || index}>
                    <div className="sales-invoice-item__top">
                      <div className="sales-invoice-item__name-wrap">
                        <strong className="sales-invoice-item__name">{item.productName}</strong>
                        <span className="sales-invoice-item__variant">
                          {[item.variant, item.size].filter(Boolean).join(" - ")}
                          {item.addonNames?.length ? ` • +${item.addonNames.join(", ")}` : ""}
                        </span>
                        {item.notes && (
                          <span className="sales-invoice-item__note">📝 {item.notes}</span>
                        )}
                      </div>
                      <div className="sales-invoice-item__actions">
                        <button
                          type="button"
                          className="btn-line-action"
                          onClick={() => editLine(item)}
                          aria-label={`تعديل خيارات ${item.productName}`}
                          title="تعديل الخيارات والحجم"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn-line-action btn-line-action--delete"
                          onClick={() => removeItem(index)}
                          aria-label={`حذف ${item.productName}`}
                          title="حذف من الفاتورة"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                    <div className="sales-invoice-item__bottom">
                      <div className="sales-stepper">
                        <button
                          type="button"
                          onClick={() => updateQty(index, -1)}
                          aria-label={`إنقاص ${item.productName}`}
                        >
                          <Minus size={12} />
                        </button>
                        <span className="sales-stepper__qty">{item.qty}</span>
                        <button
                          type="button"
                          onClick={() => updateQty(index, 1)}
                          aria-label={`زيادة ${item.productName}`}
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                      <span className="sales-invoice-item__price">
                        {money(item.price * item.qty)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="sales-invoice-footer">
            <div className="sales-invoice-totals">
              <div className="sales-total-row">
                <span>عدد الأصناف:</span>
                <strong>{invoice.reduce((sum, i) => sum + i.qty, 0)} قطعة</strong>
              </div>
              <div className="sales-total-row sales-total-row--grand">
                <span>الإجمالي النهائي:</span>
                <strong className="sales-grand-price">{total.toFixed(2)} ج.م</strong>
              </div>
            </div>
            <button
              type="button"
              className="btn-confirm-order"
              disabled={saving || !invoice.length || (isTable && !tableContext)}
              onClick={confirm}
            >
              <CheckCircle2 size={18} />
              <span>{saving ? "جاري التأكيد..." : "تأكيد وإرسال الطلب"}</span>
            </button>
          </div>
        </aside>
      </div>

      <SalesOptionsDialog
        product={picking}
        isOpen={Boolean(picking)}
        initial={pickedDefaults}
        onClose={() => {
          setPicking(null);
          setPickedDefaults(null);
          setEditingKey(null);
        }}
        onConfirm={confirmSelection}
      />
    </div>
  );
}
