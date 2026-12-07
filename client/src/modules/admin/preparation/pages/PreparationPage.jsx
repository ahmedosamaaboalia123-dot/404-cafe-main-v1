import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import ServerPagination from "@/shared/components/ServerPagination/ServerPagination";
import {
  useMarkPreparationItemReady,
  useMarkPreparationWholeReady,
  usePreparationBatchSummary,
  usePreparationScreen,
  useRevertPreparationItemReady,
  useRevertPreparationWholeReady,
} from "../hooks/usePreparationScreen";
import { useKdsMasterTimer } from "../hooks/useKdsMasterTimer";
import { useScreenWakeLock } from "../hooks/useScreenWakeLock";
import { kdsAudioEngine } from "../services/kds-audio.engine";
import { kdsStorageAdapter } from "../services/kds-storage.adapter";
import "../styles/PreparationPage.css";

const TABS = [
  { key: "current", label: "جاري التحضير" },
  { key: "ready", label: "الطلبات الجاهزة" },
];

// PRP-F09: Distinctive packaging & fulfillment visual labeling
const TYPE_LABELS = {
  DELIVERY: "🛵 دليفري (معزول)",
  DINE_IN: "🍽️ صالة (زجاج/خزف)",
  TAKEAWAY: "🥡 سفري (ورقي)",
};

const tableLabel = (order) => {
  const num = Number(order.tableNumber);
  return Number.isInteger(num) && num > 0 ? `🍽️ طاولة ${num}` : "🍽️ صالة زجاج";
};

const typeLabel = (order) => {
  if (order.fulfillmentType === "DINE_IN") return tableLabel(order);
  return TYPE_LABELS[order.fulfillmentType] || order.fulfillmentType || "—";
};

const formatTime = (isoString) => {
  if (!isoString) return "";
  try {
    const d = new Date(isoString);
    return d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
};

const errorText = (e) =>
  e?.response?.data?.error?.messageAr ||
  e?.response?.data?.detail ||
  e?.response?.data?.message ||
  e?.message ||
  "تعذر تنفيذ العملية";

export default function PreparationPage() {
  const navigate = useNavigate();

  // PRP-S08: Screen WakeLock keeping KDS tablet awake
  useScreenWakeLock();

  // PRP-S19: Unified Master Timer for 60 FPS elapsed badges without memory leaks
  const { getElapsedTime } = useKdsMasterTimer(1000);

  // Load persistent station & display settings (PRP-S17)
  const [settings, setSettings] = useState(() => kdsStorageAdapter.loadSettings());
  const [activeTab, setActiveTab] = useState("current");
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState(null);
  const [actionError, setActionError] = useState("");

  const updateSetting = (patch) => {
    const updated = kdsStorageAdapter.saveSettings(patch);
    if (updated) setSettings(updated);
  };

  // Sound & audio unlock on user interaction
  const toggleSound = () => {
    const nextSound = !settings.soundEnabled;
    updateSetting({ soundEnabled: nextSound });
    kdsAudioEngine.setSoundEnabled(nextSound);
    if (nextSound) {
      kdsAudioEngine.unlock();
      kdsAudioEngine.playNewTicketChime();
    }
  };

  const toggleHighContrast = () => {
    updateSetting({ highContrast: !settings.highContrast });
  };

  // KDS query with resilient Stale-While-Revalidate and Realtime events
  const {
    items = [],
    summary = { current: 0, ready: 0 },
    isLoading,
    isError,
    error,
    isStaleFallback,
    connectionStatus,
    frozenCancelledTickets = [],
    dismissCancelledTicket,
    data,
  } = usePreparationScreen({
    group: "all",
    tab: activeTab,
    station: "all",
    page,
    limit: 20,
    soundEnabled: settings.soundEnabled,
  });

  // Mutations for item and whole order actions (PRP-F04, PRP-F08)
  const markItemReadyMutation = useMarkPreparationItemReady();
  const revertItemReadyMutation = useRevertPreparationItemReady();
  const markWholeReadyMutation = useMarkPreparationWholeReady();
  const revertWholeReadyMutation = useRevertPreparationWholeReady();

  // PRP-F11: Item Batch Aggregation for Peak Kitchen Service
  const { data: batchData } = usePreparationBatchSummary("all");

  // First click anywhere on the page unlocks Web Audio API
  useEffect(() => {
    const unlockAudio = () => {
      kdsAudioEngine.unlock();
    };
    window.addEventListener("click", unlockAudio, { once: true });
    return () => window.removeEventListener("click", unlockAudio);
  }, []);

  const openOrder = (order) => {
    navigate(`/admin/orders/preparation/${order.id}`);
  };

  const toggleViewMode = () => {
    const nextMode = settings.viewMode === "carousel" ? "grid" : "carousel";
    updateSetting({ viewMode: nextMode });
  };

  const toggleBatchBar = () => {
    updateSetting({ showBatchBar: !settings.showBatchBar });
  };

  const markWholeReady = async (order) => {
    if (busyId) return;
    setBusyId(order.id);
    setActionError("");
    try {
      await markWholeReadyMutation.mutateAsync({
        orderId: order.id,
        body: { expectedVersion: order.version ?? 0 },
      });
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setBusyId(null);
    }
  };

  const revertWholeReady = async (order) => {
    if (busyId) return;
    setBusyId(order.id);
    setActionError("");
    try {
      await revertWholeReadyMutation.mutateAsync({
        orderId: order.id,
        body: { expectedVersion: order.version ?? 0 },
      });
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setBusyId(null);
    }
  };

  const markItemReady = async (itemId, order) => {
    if (busyId) return;
    setBusyId(`item-${itemId}`);
    setActionError("");
    try {
      await markItemReadyMutation.mutateAsync({
        itemId,
        body: { expectedOrderVersion: order.version ?? 0 },
      });
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setBusyId(null);
    }
  };

  const revertItemReady = async (itemId) => {
    if (busyId) return;
    setBusyId(`item-${itemId}`);
    setActionError("");
    try {
      await revertItemReadyMutation.mutateAsync({ itemId });
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setBusyId(null);
    }
  };

  // PRP-F17: Dispatch quick kitchen ticket or cup sticker print
  const printTicket = (order) => {
    const itemsHtml = (order.items || [])
      .map(
        (it) => `
        <div style="display:flex; justify-content:space-between; margin-bottom:4px; font-weight:bold;">
          <span>${it.productName} ${[it.typeName, it.sizeName].filter(Boolean).join(" - ")}</span>
          <span>×${it.quantity}</span>
        </div>
        ${it.addonNames?.length ? `<div style="font-size:12px; color:#0369a1;">إضافات: ${it.addonNames.join(", ")}</div>` : ""}
        ${it.allergens?.length ? `<div style="font-size:12px; color:#b91c1c; font-weight:bold;">حساسية: ${it.allergens.join(", ")}</div>` : ""}
        ${it.notes ? `<div style="font-size:12px; color:#b45309;">ملاحظات: ${it.notes}</div>` : ""}
      `
      )
      .join("");

    const win = window.open("", "_blank", "width=380,height=520");
    if (!win) return;
    win.document.write(`
      <html dir="rtl">
        <head>
          <title>بون تحضير #${order.orderNumber}</title>
          <style>
            body { font-family: system-ui, sans-serif; padding: 12px; font-size: 14px; width: 72mm; margin: 0 auto; }
            h2 { margin: 0 0 6px 0; text-align: center; border-bottom: 2px solid #000; padding-bottom: 6px; }
            .meta { font-size: 12px; margin-bottom: 8px; border-bottom: 1px dashed #666; padding-bottom: 6px; }
          </style>
        </head>
        <body>
          <h2>طلب #${order.orderNumber}</h2>
          <div class="meta">
            <div>نوع الطلب: ${typeLabel(order)}</div>
            <div>الوقت: ${formatTime(order.createdAt)}</div>
            <div>العميل: ${order.customer?.name || "عميل محلي"}</div>
          </div>
          <div>${itemsHtml}</div>
          <script>window.print(); setTimeout(() => window.close(), 600);</script>
        </body>
      </html>
    `);
    win.document.close();
  };

  // PRP-F13 & PRP-D20: Frozen Red Cancellation Ticket (60s retention buffer)
  const renderFrozenCancelledCard = (ticket) => (
    <article
      key={`cancelled-${ticket.id}`}
      className="prep-card prep-card--frozen-cancelled"
    >
      <div className="prep-card__cancelled-banner">
        🚨 تم إلغاء الطلب — توقف عن التحضير فوراً!
      </div>
      <div className="prep-card__header">
        <div className="prep-card__meta">
          <span className="prep-card__type">{typeLabel(ticket)}</span>
          <div className="prep-card__time tabular-nums">{formatTime(ticket.createdAt)}</div>
        </div>
        <div className="prep-card__num tabular-nums">#{ticket.orderNumber}</div>
      </div>
      <div className="prep-card__cancellation-reason">
        سبب الإلغاء: {ticket.cancellationReason || "طلب العميل إلغاء المشروب"}
      </div>
      <ul className="prep-card__items">
        {(ticket.items || []).map((item) => (
          <li key={item.id} className="prep-card__item prep-card__item--cancelled">
            <div className="prep-card__item-main">
              <span className="prep-card__item-name">
                <del>{item.productName || "—"}</del>
                <span className="prep-card__item-cancelled-tag">❌ توقف</span>
              </span>
              <span className="prep-card__qty tabular-nums">×{item.quantity ?? 1}</span>
            </div>
          </li>
        ))}
      </ul>
      <div className="prep-card__actions">
        <button
          className="btn-dismiss-cancelled"
          onClick={() => dismissCancelledTicket(ticket.id)}
          title="إخفاء كارت الإلغاء المتجمد"
        >
          ✓ فهمت / إخفاء التنبيه
        </button>
      </div>
    </article>
  );

  const renderCard = (order) => {
    const orderItems = Array.isArray(order.items) ? order.items : [];
    const busy = busyId === order.id;
    const elapsed = getElapsedTime(order.createdAt);
    const hasAppended = Boolean(order.hasAppendedItems || orderItems.some((it) => it.roundNumber > 1));
    const isStaleReady = activeTab === "ready" && elapsed.minutes >= 10; // PRP-F18: Stale Cold Ready Alert (> 10m)
    // PRP-F14: Rush / VIP priority flags
    const isRush = Boolean(order.isRush || order.priority === "RUSH" || order.priority === "VIP");
    // WARN-07: Preparation delay alert (> 15 minutes)
    const isDelayed = activeTab === "current" && (order.isDelayed || elapsed.seconds >= 900);

    return (
      <article
        key={order.id}
        className={`prep-card prep-card--${String(order.fulfillmentType || "").toLowerCase()} ${
          isRush ? "prep-card--rush" : ""
        } ${isDelayed ? "prep-card--delayed" : ""}`}
      >
        <div className="prep-card__header">
          <div className="prep-card__meta">
            <div className="prep-card__badges">
              {/* PRP-F14: Rush VIP badge */}
              {isRush && (
                <span className="prep-card__rush-badge" title="طلب مستعجل بأولوية تحضير قصوى">
                  ⚡ مستعجل VIP
                </span>
              )}
              {/* WARN-07: Delay alert badge */}
              {isDelayed && (
                <span className="prep-card__delayed-badge" title="تأخر تحضير الطلب لأكثر من 15 دقيقة">
                  ⚠️ متأخر ({Math.max(15, Math.floor(elapsed.seconds / 60))}د)
                </span>
              )}
              <span className="prep-card__type">{typeLabel(order)}</span>
              {hasAppended && (
                <span className="prep-card__append-flash" title="تمت إضافة أصناف جديدة أثناء التحضير">
                  ⚠️ ملحق
                </span>
              )}
              {order.hasAllergyAlert && (
                <span className="prep-card__allergy-badge" title="تحذير حساسية غذائية مرافق للطلب">
                  ⚠️ حساسية
                </span>
              )}
              {isStaleReady && (
                <span className="prep-card__stale-badge" title="تجاوز الطلب 10 دقائق على رف الاستلام">
                  {"❄️ بارد (> 10د)"}
                </span>
              )}
            </div>
            <div className="prep-card__time tabular-nums">{formatTime(order.createdAt)}</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "2px" }}>
            <div className="prep-card__num tabular-nums">#{order.orderNumber}</div>
          </div>
        </div>

        <ul className="prep-card__items">
          {orderItems.map((item) => {
            const isItemReady = item.status === "READY";
            const isItemCancelled = item.status === "CANCELLED";
            const isItemBusy = busyId === `item-${item.id}`;

            return (
              <li
                key={item.id}
                className={`prep-card__item ${
                  isItemCancelled
                    ? "prep-card__item--cancelled"
                    : isItemReady
                    ? "prep-card__item--ready"
                    : ""
                }`}
              >
                <div className="prep-card__item-main">
                  <span className="prep-card__item-name">
                    {isItemCancelled ? <del>{item.productName || "—"}</del> : (item.productName || "—")}
                    {isItemCancelled && (
                      <span className="prep-card__item-cancelled-tag">❌ ملغي</span>
                    )}
                    {item.roundNumber > 1 && (
                      <span className="prep-card__round-badge">جولة {item.roundNumber}</span>
                    )}
                  </span>
                  <div className="prep-card__item-actions">
                    <span className="prep-card__qty tabular-nums">×{item.quantity ?? 1}</span>
                    {activeTab === "current" && !isItemCancelled && (
                      isItemReady ? (
                        <button
                          className="btn-item-undo"
                          disabled={isItemBusy || busy}
                          onClick={() => revertItemReady(item.id)}
                          title="إلغاء تحضير هذا الصنف وإرجاعه قيد التحضير"
                        >
                          ↩️ تراجع
                        </button>
                      ) : (
                        <button
                          className="btn-item-check"
                          disabled={isItemBusy || busy}
                          onClick={() => markItemReady(item.id, order)}
                          title="تحديد الصنف كجاهز"
                        >
                          ✓ تم
                        </button>
                      )
                    )}
                  </div>
                </div>

                {[item.typeName, item.sizeName].filter(Boolean).length > 0 && (
                  <div className="prep-card__variant">
                    {[item.typeName, item.sizeName].filter(Boolean).join(" / ")}
                  </div>
                )}

                {/* PRP-F02: Drink Customizations (addons, milk, shots) */}
                {item.addonNames && item.addonNames.length > 0 && (
                  <div className="prep-card__addons">
                    ☕ إضافات: {item.addonNames.join("، ")}
                  </div>
                )}

                {/* PRP-F15: Food Allergens */}
                {item.allergens && item.allergens.length > 0 && (
                  <div className="prep-card__item-allergy">
                    ⚠️ حساسية: {item.allergens.join("، ")}
                  </div>
                )}

                {item.notes && <div className="prep-card__notes">ملاحظات: {item.notes}</div>}
              </li>
            );
          })}
          {orderItems.length === 0 && <li className="prep-empty">لا توجد أصناف في هذا القسم</li>}
        </ul>

        <div className="prep-card__actions">
          {activeTab === "current" ? (
            <button
              className="btn-ready"
              disabled={busy}
              onClick={() => markWholeReady(order)}
            >
              {busy ? "جاري الإتمام..." : "تم التحضير"}
            </button>
          ) : (
            <>
              {/* PRP-F08: Revert whole completed order back to preparing */}
              <button
                className="btn-undo-whole"
                disabled={busy}
                onClick={() => revertWholeReady(order)}
                title="إرجاع الطلب كاملاً إلى طابور التحضير"
              >
                ↩️ إرجاع للتحضير
              </button>
              {order.fulfillmentType === "DELIVERY" && (
                <button
                  className="btn-deliver"
                  disabled={busy}
                  onClick={() => navigate(`/admin/orders/busy/online/${order.id}`)}
                >
                  اختيار المندوب
                </button>
              )}
            </>
          )}
          <button className="btn-open" disabled={busy} onClick={() => openOrder(order)}>
            فتح
          </button>
        </div>
      </article>
    );
  };

  const statusLabel =
    connectionStatus === "ONLINE"
      ? "متصل 🟢"
      : connectionStatus === "RECONNECTING"
        ? "إعادة الاتصال... 🟡"
        : "غير متصل 🔴";

  return (
    <div className={`prep-page ${settings.highContrast ? "kds-high-contrast" : ""}`}>
      <PageHeader title="شاشة تحضير الطلبات KDS" breadcrumbs={["المطبخ", "شاشة التحضير"]} />

      {/* KDS Control Bar (PRP-F06, PRP-F19, PRP-S13) */}
      <div className="kds-control-bar">
        {/* Current vs Ready Queue Tabs */}
        <div className="kds-control-bar__tabs">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              className={`kds-tab-pill ${activeTab === tab.key ? "active" : ""}`}
              onClick={() => {
                setActiveTab(tab.key);
                setPage(1);
                setActionError("");
              }}
            >
              {tab.label}
              <span className="tabular-nums">
                {" "}
                ({tab.key === "current" ? summary.current || 0 : summary.ready || 0})
              </span>
            </button>
          ))}
        </div>

        {/* Action Controls & Telemetry Status */}
        <div className="kds-control-bar__actions">
          <span
            className={`kds-status-pill kds-status-pill--${String(connectionStatus).toLowerCase()}`}
          >
            {statusLabel}
          </span>

          <button
            className={`kds-btn-action ${settings.soundEnabled ? "active" : ""}`}
            onClick={toggleSound}
            title={settings.soundEnabled ? "كتم التنبيهات الصوتية" : "تفعيل التنبيهات الصوتية"}
          >
            {settings.soundEnabled ? "🔊 صوت منبه مفعّل" : "🔇 تنبيه صامت"}
          </button>

          <button
            className={`kds-btn-action ${settings.highContrast ? "active" : ""}`}
            onClick={toggleHighContrast}
            title="وضع التباين العالي للبار والمطبخ"
          >
            {settings.highContrast ? "☀️ تباين عادي" : "🌙 تباين عالي KDS"}
          </button>

          {/* PRP-F11: Batch items aggregation bar toggle */}
          <button
            className={`kds-btn-action ${settings.showBatchBar ? "active" : ""}`}
            onClick={toggleBatchBar}
            title="عرض أو إخفاء شريط تجميع الدفعات قيد الإعداد"
          >
            {settings.showBatchBar ? "📊 إخفاء الدفعات" : "📊 شريط الدفعات"}
          </button>

          {/* PRP-F20: Horizontal Queue View vs Grid Toggle */}
          <button
            className={`kds-btn-action ${settings.viewMode === "carousel" ? "active" : ""}`}
            onClick={toggleViewMode}
            title="التبديل بين العرض الشبكي وطابور الكروت الأفقي المتدفق"
          >
            {settings.viewMode === "carousel" ? "🔲 شبكة الكروت" : "↔️ طابور أفقي"}
          </button>
        </div>
      </div>

      {/* PRP-F11: Item Batch Aggregation Bar */}
      {settings.showBatchBar && batchData?.batches?.length > 0 && (
        <div className="kds-batch-bar">
          <div className="kds-batch-bar__title">
            🔥 تجميع الدفعات ({batchData.totalPendingItems} صنف قيد الإعداد):
          </div>
          <div className="kds-batch-bar__items">
            {batchData.batches.map((batch, idx) => (
              <span key={idx} className="kds-batch-pill">
                <span>{batch.displayName}</span>
                <span className="kds-batch-pill__qty">×{batch.totalQuantity}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Stale Network Resilience Notice (PRP-S12) */}
      {isStaleFallback && (
        <div className="kds-stale-banner">
          ⚠️ تنبيه انقطاع الاتصال: يتم عرض آخر نسخة محفوظة من الطلبات لحين عودة الشبكة.
        </div>
      )}

      {/* Action / Load Error */}
      {(actionError || (isError && !isStaleFallback)) && (
        <div role="alert" className="prep-error">
          {errorText(actionError || error)}
        </div>
      )}

      {/* Main KDS Grid (PRP-F20 Carousel Support, PRP-D20 Frozen Red Cancellation Tickets) */}
      {isLoading && !items.length && !frozenCancelledTickets.length ? (
        <p className="prep-loading">جاري استقبال تذاكر الطلبات...</p>
      ) : items.length === 0 && frozenCancelledTickets.length === 0 ? (
        <p className="prep-empty">لا توجد طلبات في هذه المحطة حالياً</p>
      ) : (
        <>
          <div
            className={`prep-grid ${
              settings.viewMode === "carousel" ? "prep-grid--carousel" : ""
            }`}
          >
            {frozenCancelledTickets.map(renderFrozenCancelledCard)}
            {items.map(renderCard)}
          </div>
          <ServerPagination
            meta={data?.pageMeta}
            onPageChange={setPage}
            disabled={isLoading}
            label="طلب"
          />
        </>
      )}
    </div>
  );
}
