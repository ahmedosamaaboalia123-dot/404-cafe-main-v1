import { useMemo, useState } from "react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { AsyncState, Money, ServerPagination } from "@/shared/components";
import Button from "@/shared/components/Button/Button";
import Input from "@/shared/components/Input/Input";
import Select from "@/shared/components/Select/Select";
import { can } from "@/modules/auth/permissions/permission";
import { useAuthStore } from "@/store/authStore";
import {
  useDrawerReport,
  useInventoryReport,
  useReportScreen,
  useSalesReport,
  useSupplierReport,
} from "../hooks/report.queries";
import {
  firstReportFormError,
  reportRangeSchema,
  salesFilterSchema,
  supplierReportFilterSchema,
} from "../schemas/report.schema";
import "../styles/FinancialReportsPage.css";

const TABS = [
  { id: "overview", label: "📊 لوحة القرارات التنفيذية" },
  { id: "sales", label: "💰 المبيعات والأرباح" },
  { id: "inventory", label: "📦 المخزون والهدر" },
  { id: "drawer", label: "💵 حركة الدرج والسيولة" },
  { id: "suppliers", label: "🤝 الموردين والمديونيات" },
];

const QUICK_PRESETS = [
  { id: "today", label: "اليوم" },
  { id: "yesterday", label: "أمس" },
  { id: "last7days", label: "آخر 7 أيام" },
  { id: "thisMonth", label: "هذا الشهر" },
  { id: "custom", label: "مخصص" },
];

const COMPARE_OPTIONS = [
  { value: "previous_period", label: "مقارنة بالفترة السابقة" },
  { value: "none", label: "بدون مقارنة" },
];

const CHANNEL_OPTIONS = [
  { value: "ADMIN", label: "نقطة البيع (POS/الإدارة)" },
  { value: "CUSTOMER_WEB", label: "طلب أونلاين (الموقع)" },
  { value: "TABLE", label: "صالة الطاولات" },
];

const CHANNEL_COLORS = {
  ADMIN: "#3b82f6",
  CUSTOMER_WEB: "#10b981",
  TABLE: "#f59e0b",
  TAKEAWAY: "#8b5cf6",
  DELIVERY: "#ec4899",
  DEFAULT: "#64748b",
};

const SUMMARY_LABELS = {
  totalSales: "إجمالي المبيعات",
  netSales: "صافي المبيعات",
  grossSales: "إجمالي المبيعات",
  sales: "المبيعات",
  total: "الإجمالي",
  totalAmount: "إجمالي المبلغ",
  revenue: "الإيراد",
  totalRevenue: "إجمالي الإيراد",
  cost: "التكلفة",
  costTotal: "إجمالي التكلفة",
  totalCost: "إجمالي التكلفة",
  cogs: "تكلفة البضاعة المباعة (COGS)",
  grossProfit: "إجمالي الربح",
  refunded: "المسترد",
  profit: "الربح",
  profitTotal: "إجمالي الربح",
  totalProfit: "إجمالي الربح",
  net: "الصافي",
  netShift: "صافي الوردية",
  netTotal: "الصافي الإجمالي",
  discount: "الخصم",
  tax: "الضريبة",
  invoices: "عدد الفواتير",
  invoiceCount: "عدد الفواتير",
  orders: "عدد الطلبات",
  orderCount: "عدد الطلبات",
  transactions: "عدد الحركات",
  transactionCount: "عدد الحركات",
  movements: "عدد الحركات",
  stockValue: "قيمة المخزون",
  totalValue: "إجمالي القيمة",
  inventoryValue: "قيمة المخزون",
  batchCount: "عدد الدفعات",
  expiringBatches: "دفعات قريبة الانتهاء",
  quantity: "الكمية",
  totalQuantity: "إجمالي الكمية",
  debtBalance: "الدين الحالي",
  receivableBalance: "المستحق الحالي",
  totalDebt: "إجمالي الديون",
  totalReceivable: "إجمالي المستحقات",
  supplierDebt: "ديون الموردين",
  supplierReceivable: "مستحقات الموردين",
  delegateOutstanding: "مستحقات المناديب",
  paid: "المدفوع",
  totalPaid: "إجمالي المدفوع",
  due: "المستحق",
  balance: "الرصيد",
  closingBalance: "رصيد الإغلاق",
  openingBalance: "رصيد الافتتاح",
  cashIn: "الوارد النقدي",
  totalCashIn: "إجمالي الوارد",
  totalShifts: "إجمالي الورديات",
  cashOut: "الصادر النقدي",
  delegates: "عدد المناديب",
  suppliers: "عدد الموردين",
  settled: "المسوّاة",
  activeDelegates: "مناديب نشطون",
  assignments: "عدد المهام",
  count: "العدد",
  expiredBatches: "دفعات منتهية الصلاحية",
  withdrawalValue: "قيمة المسحوبات",
  openShifts: "ورديات مفتوحة",
  debt: "الديون",
  receivable: "المستحقات",
  outstanding: "المبالغ غير المسواة",
  failedDeliveries: "توصيلات متعثرة",
  netProfit: "صافي الربح",
};

const TERM_LABELS = Object.freeze({
  ADMIN: "الإدارة / POS",
  CUSTOMER_WEB: "موقع العملاء",
  TABLE: "الطاولات",
  DINE_IN: "داخل الصالة",
  TAKEAWAY: "تيك أواي",
  DELIVERY: "توصيل",
  MANUAL: "يدوي",
  EXPENSE: "مصروف",
  OTHER_INCOME: "إيراد آخر",
  SUPPLIER_DEBT_PAYMENT: "سداد دين مورد",
  SUPPLIER_RECEIVABLE_COLLECTION: "تحصيل مستحق من مورد",
  DEBT: "دين",
  RECEIVABLE: "مستحق",
  DEBT_PAYMENT: "سداد دين",
  RECEIVABLE_COLLECTION: "تحصيل مستحق",
  Order: "الطلبات",
  Inventory: "المخزون",
  Drawer: "الدرج",
  Supplier: "الموردون",
  Delegate: "المناديب",
  COMPLETED: "مكتمل",
  PENDING: "قيد الانتظار",
  CANCELLED: "ملغي",
  PURCHASE_RECEIPT: "استلام شراء",
  PURCHASE_RETURN: "مرتجع شراء",
  SALE_CONSUMPTION: "استهلاك مبيعات",
  SALE_CANCELLATION_RESTORE: "استرجاع إلغاء بيع",
  WITHDRAWAL: "سحب",
  IN: "وارد",
  OUT: "صادر",
  ORDER_CASH_SALE: "بيع نقدي",
  COD_SETTLEMENT: "تسوية تحصيل عند الاستلام",
  rawMaterials: "المواد الخام",
  rawMaterialBatches: "دفعات المواد",
  drawerShifts: "ورديات الدرج",
});

function translateTerm(value) {
  if (value == null || value === "") return "—";
  return TERM_LABELS[value] || (/^[\u0600-\u06ff\s\d،.%-]+$/.test(String(value)) ? value : String(value));
}

const COUNT_KEYS = new Set([
  "invoices",
  "invoiceCount",
  "orders",
  "orderCount",
  "transactions",
  "transactionCount",
  "movements",
  "count",
  "totalCount",
  "batchCount",
  "expiringBatches",
  "expiredBatches",
  "openShifts",
  "totalShifts",
  "activeDelegates",
  "failedDeliveries",
  "assignments",
  "quantity",
  "totalQuantity",
  "delegates",
  "suppliers",
]);

function cleanParams(params) {
  return Object.fromEntries(
    Object.entries(params).filter(([, value]) => value !== "" && value !== null && value !== undefined),
  );
}

function labelFor(key) {
  return SUMMARY_LABELS[key] || "بيان إضافي";
}

function isCountKey(key) {
  return COUNT_KEYS.has(key);
}

function MoneyCell({ value }) {
  if (value === null || value === undefined || value === "") return <span>—</span>;
  return <Money value={value} />;
}

function summaryEntries(summary) {
  if (!summary || typeof summary !== "object") return [];
  return Object.entries(summary);
}

function getPresetRange(preset) {
  const now = new Date();
  const format = (d) => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  if (preset === "today") {
    const d = format(now);
    return { from: d, to: d };
  }
  if (preset === "yesterday") {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    const d = format(y);
    return { from: d, to: d };
  }
  if (preset === "last7days") {
    const past = new Date(now);
    past.setDate(past.getDate() - 6);
    return { from: format(past), to: format(now) };
  }
  if (preset === "thisMonth") {
    const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: format(firstDay), to: format(now) };
  }
  return { from: "", to: "" };
}

function SummaryGrid({ summary, excludeKeys = [] }) {
  const entries = summaryEntries(summary).filter(([key]) => !excludeKeys.includes(key));
  if (entries.length === 0) return <p className="fr-empty">لا يوجد ملخص لهذه الفترة.</p>;
  return (
    <div className="fr-summary-grid">
      {entries.map(([key, value]) => (
        <article key={key} className="fr-summary-card">
          <span className="fr-summary-card-label">{labelFor(key)}</span>
          <strong className="fr-summary-card-val">
            {value === null || value === undefined || value === "" ? (
              "—"
            ) : isCountKey(key) || typeof value === "boolean" ? (
              typeof value === "boolean" ? (value ? "نعم" : "لا") : String(value)
            ) : typeof value === "number" || !Number.isNaN(Number(value)) ? (
              <Money value={value} />
            ) : (
              translateTerm(value)
            )}
          </strong>
        </article>
      ))}
    </div>
  );
}

function QualityBanner({ dataQuality, failedSources }) {
  const failed = Array.isArray(failedSources) ? failedSources : [];
  if (dataQuality !== "ERROR" && failed.length === 0) return null;
  return (
    <p className="fr-quality-banner" role="alert">
      ⚠️ جودة البيانات: غير مكتملة{failed.length > 0 ? ` — مصادر متعثرة: ${failed.map(translateTerm).join("، ")}` : ""}.
      القيم المتأثرة تظهر بعلامة (—).
    </p>
  );
}

function DataTable({ columns, rows, emptyText = "لا توجد بيانات في الفترة المحددة" }) {
  return (
    <div className="fr-table-wrap">
      <table>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="fr-empty">
                {emptyText}
              </td>
            </tr>
          ) : (
            rows.map((row, index) => (
              <tr key={row.key || index}>
                {row.cells.map((cell, cellIndex) => (
                  <td key={cellIndex}>{cell}</td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

const rowDate = (row) => row.date || row.day || row.period || row.occurredOn || row.createdAt || "—";
const rowInvoices = (row) => row.invoices ?? row.invoiceCount ?? row.count ?? "—";
const rowChannel = (row) => translateTerm(row.channel);
const rowProduct = (row) => {
  const name = row.product || row.productName || row.name;
  if (!name) return "—";
  return row.size ? `${name} — ${row.size}` : name;
};

/* -------------------------------------------------------------
 * 1. Overview Tab (غرفة دعم القرار والتحليلات التنفيذية)
 * ------------------------------------------------------------- */
function OverviewTab() {
  const [preset, setPreset] = useState("thisMonth");
  const initialDates = useMemo(() => getPresetRange("thisMonth"), []);
  const [from, setFrom] = useState(initialDates.from);
  const [to, setTo] = useState(initialDates.to);
  const [compare, setCompare] = useState("previous_period");
  const [formError, setFormError] = useState("");

  const [applied, setApplied] = useState({
    from: initialDates.from,
    to: initialDates.to,
    compare: "previous_period",
  });

  const query = useReportScreen(applied);

  const handlePresetClick = (pId) => {
    setPreset(pId);
    if (pId !== "custom") {
      const dates = getPresetRange(pId);
      setFrom(dates.from);
      setTo(dates.to);
      const nextApplied = cleanParams({ from: dates.from, to: dates.to, compare });
      setFormError("");
      setApplied(nextApplied);
    }
  };

  const applyCustom = (event) => {
    if (event) event.preventDefault();
    const result = reportRangeSchema.safeParse(cleanParams({ from, to, compare }));
    if (!result.success) {
      setFormError(firstReportFormError(result));
      return;
    }
    setFormError("");
    setApplied(result.data);
  };

  const screen = query.data;
  const cards = screen?.cards || {};
  const trend = screen?.charts?.salesTrend || [];
  const channelMix = screen?.charts?.channelMix || [];
  const topProducts = screen?.topProducts || [];
  const insights = screen?.insights || [];
  const alerts = screen?.alerts || [];

  // Calculations for executive badges
  const netSalesNum = Number(cards.netSales);
  const rawFoodCostPct =
    cards.foodCostPercent ??
    (Number.isFinite(netSalesNum) && netSalesNum > 0 && cards.cogs != null
      ? Math.round((Number(cards.cogs) / netSalesNum) * 100)
      : null);
  const rawGrossMarginPct =
    cards.grossMarginPercent ??
    (Number.isFinite(netSalesNum) && netSalesNum > 0 && cards.grossProfit != null
      ? Math.round((Number(cards.grossProfit) / netSalesNum) * 100)
      : null);
  const foodCostPct =
    rawFoodCostPct !== null && Number.isFinite(Number(rawFoodCostPct)) ? Number(rawFoodCostPct) : null;
  const grossMarginPct =
    rawGrossMarginPct !== null && Number.isFinite(Number(rawGrossMarginPct)) ? Number(rawGrossMarginPct) : null;

  // Chart data formatting
  const trendChartData = useMemo(() => {
    return trend.map((t) => ({
      date: t.day || t.date || t.period || "",
      sales: Number(t.sales ?? t.netSales ?? t.total ?? 0),
      cogs: Number(t.cogs ?? t.cost ?? 0),
      profit: Number(t.profit ?? t.grossProfit ?? 0),
      orders: Number(t.orders ?? t.orderCount ?? 0),
    }));
  }, [trend]);

  return (
    <section className="fr-section" aria-label="لوحة القرارات والتحليلات التنفيذية">
      {/* Quick Time Preset Filters */}
      <div className="fr-quick-filters-card">
        <div className="fr-preset-buttons">
          <span className="fr-preset-label">الفترة الزمنية:</span>
          {QUICK_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`fr-btn-preset ${preset === p.id ? "active" : ""}`}
              onClick={() => handlePresetClick(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>

        {preset === "custom" && (
          <form className="fr-custom-toolbar" onSubmit={applyCustom}>
            <Input label="من تاريخ" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input label="إلى تاريخ" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            <Select
              label="المقارنة"
              value={compare}
              onChange={(e) => setCompare(e.target.value)}
              options={COMPARE_OPTIONS}
            />
            <Button type="submit" loading={query.isFetching}>
              تطبيق الفلترة
            </Button>
          </form>
        )}
      </div>

      {formError && (
        <p className="fr-error" role="alert">
          {formError}
        </p>
      )}

      <AsyncState loading={query.isLoading} error={query.error} onRetry={query.refetch} empty={false}>
        <QualityBanner dataQuality={screen?.dataQuality} failedSources={screen?.failedSources} />

        {screen?.period && (
          <div className="fr-period-bar">
            <span>📅 نطاق التقرير الحالي: <strong>{screen.period.from || "البداية"}</strong> إلى <strong>{screen.period.to || "اليوم"}</strong></span>
            {screen.comparisonPeriod ? (
              <span className="fr-comp-badge">مقارنة مع: {screen.comparisonPeriod.from || "—"} إلى {screen.comparisonPeriod.to || "—"}</span>
            ) : (
              <span className="fr-comp-badge muted">بدون فترة مقارنة</span>
            )}
          </div>
        )}

        {/* 4 Executive KPI Cards */}
        <div className="fr-exec-kpis">
          {/* 1. Net Sales */}
          <div className="fr-exec-card card-sales">
            <div className="fr-exec-header">
              <span className="fr-exec-tag">صافي المبيعات</span>
              <span className="fr-exec-icon">💰</span>
            </div>
            <div className="fr-exec-value">
              {cards.netSales !== null && cards.netSales !== undefined ? <Money value={cards.netSales} /> : "—"}
            </div>
            <div className="fr-exec-sub">
              <span>إجمالي الطلبات: <strong>{cards.orders ?? cards.orderCount ?? (trend.reduce((acc, r) => acc + (r.orders || r.orderCount || 0), 0) || "—")}</strong></span>
            </div>
          </div>

          {/* 2. COGS & Food Cost */}
          <div className="fr-exec-card card-cogs">
            <div className="fr-exec-header">
              <span className="fr-exec-tag">تكلفة البضاعة المباعة (COGS)</span>
              <span className="fr-exec-icon">📦</span>
            </div>
            <div className="fr-exec-value">
              {cards.cogs !== null && cards.cogs !== undefined ? <Money value={cards.cogs} /> : "—"}
            </div>
            <div className="fr-exec-sub">
              <span>تكلفة الخامات: </span>
              <span className={`fr-badge-metric ${foodCostPct > 35 ? "badge-danger" : "badge-safe"}`}>
                {foodCostPct !== null ? `${foodCostPct}%` : "—"}
              </span>
            </div>
          </div>

          {/* 3. Gross Profit & Margin */}
          <div className="fr-exec-card card-profit">
            <div className="fr-exec-header">
              <span className="fr-exec-tag">إجمالي الربح التشغيلي</span>
              <span className="fr-exec-icon">📈</span>
            </div>
            <div className="fr-exec-value">
              {cards.grossProfit !== null && cards.grossProfit !== undefined ? <Money value={cards.grossProfit} /> : "—"}
            </div>
            <div className="fr-exec-sub">
              <span>هامش الربح: </span>
              <span className="fr-badge-metric badge-primary">
                {grossMarginPct !== null ? `${grossMarginPct}%` : "—"}
              </span>
            </div>
          </div>

          {/* 4. Net Cash Flow */}
          <div className="fr-exec-card card-cash">
            <div className="fr-exec-header">
              <span className="fr-exec-tag">صافي السيولة النقدية بالدرج</span>
              <span className="fr-exec-icon">💵</span>
            </div>
            <div className="fr-exec-value">
              {cards.netCashFlow !== null && cards.netCashFlow !== undefined ? (
                <Money value={cards.netCashFlow} />
              ) : cards.cashIn !== null ? (
                <Money value={Number(cards.cashIn || 0) - Number(cards.cashOut || 0)} />
              ) : (
                "—"
              )}
            </div>
            <div className="fr-exec-sub">
              <span>وارد: {cards.cashIn ? <Money value={cards.cashIn} /> : "0"}</span>
              <span className="sep">•</span>
              <span>منصرف: {cards.cashOut ? <Money value={cards.cashOut} /> : "0"}</span>
            </div>
          </div>
        </div>

        {/* Smart Actionable Insights (غرفة دعم القرار) */}
        <div className="fr-decision-box">
          <div className="fr-decision-box-header">
            <div className="fr-decision-title-group">
              <span className="fr-decision-icon">🧠</span>
              <div>
                <h3 className="fr-decision-box-title">محرك القرارات والتوصيات الاستراتيجية (Executive Decision Insights)</h3>
                <p className="fr-decision-box-desc">تحليل آلي فوري يربط المبيعات والمخزون وحركة الخزينة لتوجيه قرارات الإدارة</p>
              </div>
            </div>
          </div>

          {insights.length === 0 ? (
            <div className="fr-decision-empty">
              <span>✅</span>
              <div>
                <strong>كافة المؤشرات التشغيلية والمالية تسير ضمن المعدلات الطبيعية المستهدفة.</strong>
                <p>لا توجد تنبيهات هدر أو مخاطر تكلفة أو رواكد حرجة مسجلة في هذه الفترة.</p>
              </div>
            </div>
          ) : (
            <div className="fr-insights-grid">
              {insights.map((ins, idx) => {
                const typeClass =
                  ins.type === "URGENT"
                    ? "insight-urgent"
                    : ins.type === "WARNING"
                    ? "insight-warning"
                    : ins.type === "SUCCESS"
                    ? "insight-success"
                    : "insight-info";
                const icon =
                  ins.type === "URGENT" ? "🚨" : ins.type === "WARNING" ? "⚠️" : ins.type === "SUCCESS" ? "🌟" : "💡";

                return (
                  <article key={ins.id || idx} className={`fr-insight-card ${typeClass}`}>
                    <div className="fr-insight-head">
                      <span className="fr-insight-icon">{icon}</span>
                      <strong className="fr-insight-title">{ins.title}</strong>
                      <span className="fr-insight-category">{ins.category || "تشغيلي"}</span>
                    </div>
                    <p className="fr-insight-body">{ins.message}</p>
                    {ins.action && (
                      <div className="fr-insight-action-pill">
                        <strong>التوصية المقترحة: </strong>
                        <span>{ins.action}</span>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Interactive Charts Section */}
        <div className="fr-charts-grid">
          {/* Revenue vs Cost vs Profit Area Chart */}
          <div className="fr-chart-panel">
            <div className="fr-chart-panel-header">
              <h3 className="fr-chart-panel-title">📈 منحنى الإيراد وتكلفة الخامات وإجمالي الربح</h3>
              <span className="fr-chart-panel-subtitle">توزيع الأداء المالي على مدار أيام الفترة</span>
            </div>
            {trendChartData.length === 0 ? (
              <div className="fr-empty-chart">لا توجد بيانات حركة يومية للفترة المحددة</div>
            ) : (
              <div className="fr-chart-container">
                <ResponsiveContainer width="100%" height={290}>
                  <AreaChart data={trendChartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.4} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="cogsGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="date" stroke="#64748b" fontSize={11} tickLine={false} />
                    <YAxis stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#0f172a",
                        color: "#fff",
                        borderRadius: "0px",
                        border: "1px solid #334155",
                        fontSize: "12px",
                      }}
                      formatter={(val, name) => [`${Number(val).toLocaleString("ar-EG")} ج.م`, name]}
                    />
                    <Legend wrapperStyle={{ paddingTop: "12px", fontSize: "12px" }} />
                    <Area
                      type="monotone"
                      dataKey="sales"
                      name="الإيراد (المبيعات)"
                      stroke="#10b981"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#salesGrad)"
                    />
                    <Area
                      type="monotone"
                      dataKey="profit"
                      name="إجمالي الربح"
                      stroke="#3b82f6"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#profitGrad)"
                    />
                    <Area
                      type="monotone"
                      dataKey="cogs"
                      name="تكلفة الخامات (COGS)"
                      stroke="#f43f5e"
                      strokeWidth={1.5}
                      fillOpacity={1}
                      fill="url(#cogsGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Sales Channels Mix Pie Chart */}
          <div className="fr-chart-panel">
            <div className="fr-chart-panel-header">
              <h3 className="fr-chart-panel-title">🍩 مصادر الإيراد حسب قناة البيع</h3>
              <span className="fr-chart-panel-subtitle">مساهمة كل قناة في حجم المبيعات الإجمالي</span>
            </div>
            {channelMix.length === 0 ? (
              <div className="fr-empty-chart">لا توجد بيانات قنوات بيع للفترة</div>
            ) : (
              <div className="fr-channel-mix-layout">
                <div className="fr-donut-wrap">
                  <ResponsiveContainer width="100%" height={200}>
                    <PieChart>
                      <Pie
                        data={channelMix}
                        dataKey="total"
                        nameKey="channel"
                        innerRadius={55}
                        outerRadius={80}
                        paddingAngle={3}
                      >
                        {channelMix.map((entry, index) => (
                          <Cell
                            key={`cell-${index}`}
                            fill={CHANNEL_COLORS[entry.channel] || CHANNEL_COLORS.DEFAULT}
                          />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#0f172a",
                          color: "#fff",
                          borderRadius: "0px",
                          border: "1px solid #334155",
                          fontSize: "12px",
                        }}
                        formatter={(val) => [`${Number(val).toLocaleString("ar-EG")} ج.م`, "المبيعات"]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="fr-channel-legend">
                  {channelMix.map((c) => (
                    <div key={c.channel} className="fr-channel-row">
                      <span
                        className="fr-channel-dot"
                        style={{ backgroundColor: CHANNEL_COLORS[c.channel] || CHANNEL_COLORS.DEFAULT }}
                      />
                      <span className="fr-channel-name">{translateTerm(c.channel)}</span>
                      <strong className="fr-channel-val"><Money value={c.total} /></strong>
                      <span className="fr-channel-pct">({c.sharePercent ?? c.percentage ?? 0}%)</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Operational Alerts if any */}
        {alerts.length > 0 && (
          <div className="fr-alerts-section">
            <h3 className="fr-sub-heading">⚠️ تنبيهات تشغيلية معلقة</h3>
            <ul className="fr-alerts">
              {alerts.map((alert, index) => (
                <li key={alert.id || index}>
                  {typeof alert === "string" ? alert : alert.message || alert.title || JSON.stringify(alert)}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Top Star Products Table */}
        <div className="fr-table-section">
          <div className="fr-table-section-head">
            <h3 className="fr-sub-heading">⭐ الأصناف النجوم الأكثر طلباً وإيراداً (Star Products)</h3>
            <span className="fr-badge-count">{topProducts.length} صنف</span>
          </div>
          <DataTable
            columns={["الترتيب", "الصنف والحجم", "الكمية المباعة", "إجمالي الإيراد"]}
            rows={topProducts.map((row, index) => ({
              key: row.productId || row.id || `${rowProduct(row)}-${index}`,
              cells: [
                <span key="rank" className={`fr-rank-badge rank-${index + 1}`}>#{index + 1}</span>,
                <strong>{rowProduct(row)}</strong>,
                <span key="q" className="fr-num-bold">{row.quantity ?? row.qty ?? "—"}</span>,
                <MoneyCell key="r" value={row.revenue ?? row.total ?? row.netSales} />,
              ],
            }))}
          />
        </div>

        {/* Daily Breakdown Table */}
        <div className="fr-table-section">
          <div className="fr-table-section-head">
            <h3 className="fr-sub-heading">📅 تفاصيل المبيعات اليومية</h3>
            <span className="fr-badge-count">{trend.length} يوم</span>
          </div>
          <DataTable
            columns={["التاريخ", "صافي المبيعات", "تكلفة الخامات", "إجمالي الربح", "الطلبات", "الفواتير"]}
            rows={trend.map((row, index) => ({
              key: row.id || index,
              cells: [
                rowDate(row),
                <MoneyCell key="s" value={row.sales ?? row.total ?? row.netSales} />,
                <MoneyCell key="c" value={row.cogs ?? row.cost} />,
                <MoneyCell key="p" value={row.profit ?? row.grossProfit} />,
                row.orders ?? row.orderCount ?? "—",
                rowInvoices(row),
              ],
            }))}
          />
        </div>
      </AsyncState>
    </section>
  );
}

/* -------------------------------------------------------------
 * 2. Shared Range Filters Form
 * ------------------------------------------------------------- */
function RangeFilters({ from, to, onFrom, onTo, extra, onApply, loading }) {
  return (
    <form className="fr-toolbar" onSubmit={onApply}>
      <Input label="من تاريخ" type="date" value={from} onChange={(event) => onFrom(event.target.value)} />
      <Input label="إلى تاريخ" type="date" value={to} onChange={(event) => onTo(event.target.value)} />
      {extra}
      <Button type="submit" loading={loading}>
        تحديث البيانات
      </Button>
    </form>
  );
}

/* -------------------------------------------------------------
 * 3. Sales Tab (المبيعات والأرباح التفصيلية)
 * ------------------------------------------------------------- */
function SalesTab() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [channel, setChannel] = useState("");
  const [page, setPage] = useState(1);
  const [formError, setFormError] = useState("");

  const params = useMemo(
    () => cleanParams({ from, to, channel: channel || undefined, page, limit: 10 }),
    [from, to, channel, page],
  );
  const query = useSalesReport(params);

  const apply = (event) => {
    event.preventDefault();
    if (from && to && from > to) {
      setFormError("تاريخ البداية يجب أن يسبق تاريخ النهاية");
      return;
    }
    const result = salesFilterSchema.safeParse(cleanParams({ from, to, channel: channel || undefined }));
    if (!result.success) {
      setFormError(firstReportFormError(result));
      return;
    }
    setFormError("");
    setPage(1);
    query.refetch();
  };

  const report = query.data;

  return (
    <section className="fr-section" aria-label="تقرير المبيعات">
      <RangeFilters
        from={from}
        to={to}
        onFrom={setFrom}
        onTo={setTo}
        loading={query.isFetching}
        onApply={apply}
        extra={
          <Select
            label="القناة"
            value={channel}
            onChange={(event) => setChannel(event.target.value)}
            options={CHANNEL_OPTIONS}
            placeholder="كل القنوات"
          />
        }
      />
      {formError && (
        <p className="fr-error" role="alert">
          {formError}
        </p>
      )}
      <AsyncState loading={query.isLoading} error={query.error} onRetry={query.refetch} empty={false}>
        <QualityBanner dataQuality={report?.dataQuality} failedSources={report?.failedSources} />
        <SummaryGrid summary={report?.summary} excludeKeys={["refunded"]} />
        <div className="fr-table-section">
          <div className="fr-table-section-head">
            <h3 className="fr-sub-heading">📊 سجل عمليات المبيعات حسب القناة</h3>
          </div>
          <DataTable
            columns={["الفترة", "القناة", "الفواتير", "المبيعات", "التكلفة", "الربح"]}
            rows={(report?.items || []).map((row, index) => ({
              key: row.id || index,
              cells: [
                rowDate(row),
                rowChannel(row),
                rowInvoices(row),
                <MoneyCell key="s" value={row.sales ?? row.total ?? row.netSales} />,
                <MoneyCell key="c" value={row.cost ?? row.costTotal} />,
                <MoneyCell key="p" value={row.profit ?? row.profitTotal} />,
              ],
            }))}
          />
        </div>
        <ServerPagination meta={report?.pageMeta} onPageChange={setPage} disabled={query.isFetching} label="صف" />
      </AsyncState>
    </section>
  );
}

/* -------------------------------------------------------------
 * 4. Inventory Tab (المخزون والهدر)
 * ------------------------------------------------------------- */
function InventoryTab() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [formError, setFormError] = useState("");

  const params = useMemo(() => cleanParams({ from, to, page, limit: 10 }), [from, to, page]);
  const query = useInventoryReport(params);

  const apply = (event) => {
    event.preventDefault();
    if (from && to && from > to) {
      setFormError("تاريخ البداية يجب أن يسبق تاريخ النهاية");
      return;
    }
    setFormError("");
    setPage(1);
    query.refetch();
  };

  const report = query.data;
  const valueByMaterial = report?.breakdowns?.valueByMaterial || [];
  const expiring = report?.breakdowns?.expiring || [];

  return (
    <section className="fr-section" aria-label="تقرير المخزون">
      <RangeFilters from={from} to={to} onFrom={setFrom} onTo={setTo} onApply={apply} loading={query.isFetching} />
      {formError && (
        <p className="fr-error" role="alert">
          {formError}
        </p>
      )}
      <AsyncState loading={query.isLoading} error={query.error} onRetry={query.refetch} empty={false}>
        <QualityBanner dataQuality={report?.dataQuality} failedSources={report?.failedSources} />
        <SummaryGrid summary={report?.summary} />
        <div className="fr-table-section">
          <div className="fr-table-section-head">
            <h3 className="fr-sub-heading">📦 حركات الصرف والاستهلاك والتوريد</h3>
          </div>
          <DataTable
            columns={["المادة الخام", "نوع الحركة", "الكمية", "القيمة", "التاريخ"]}
            rows={(report?.items || []).map((row, index) => ({
              key: row.id || row.materialId || index,
              cells: [
                row.materialName || row.name || "—",
                translateTerm(row.movementType || row.type || row.kind),
                row.quantity ?? row.qty ?? "—",
                <MoneyCell key="v" value={row.value ?? row.totalValue ?? row.amount} />,
                rowDate(row),
              ],
            }))}
          />
        </div>
        <ServerPagination meta={report?.pageMeta} onPageChange={setPage} disabled={query.isFetching} label="حركة" />

        <div className="fr-table-section">
          <div className="fr-table-section-head">
            <h3 className="fr-sub-heading">🏷️ توزيع القيمة المالية للمخزون</h3>
          </div>
          <DataTable
            columns={["المادة الخام", "الكمية الحالية", "إجمالي القيمة التقديرية"]}
            rows={valueByMaterial.map((row, index) => ({
              key: row.materialId || index,
              cells: [
                row.materialName || row.name || "—",
                row.quantity ?? row.qty ?? "—",
                <MoneyCell key="v" value={row.value ?? row.totalValue ?? row.amount} />,
              ],
            }))}
          />
        </div>

        <div className="fr-table-section">
          <div className="fr-table-section-head">
            <h3 className="fr-sub-heading">⏳ دفعات تقترب من انتهاء الصلاحية</h3>
          </div>
          <DataTable
            columns={["المادة الخام", "الكمية المتبقية", "تاريخ انتهاء الصلاحية"]}
            rows={expiring.map((row, index) => ({
              key: row.materialId || row.batchId || index,
              cells: [
                row.materialName || row.name || "—",
                row.quantity ?? row.qty ?? "—",
                <span key="exp" className="fr-expiry-date">{row.expiryDate || row.expiresAt || "—"}</span>,
              ],
            }))}
          />
        </div>
      </AsyncState>
    </section>
  );
}

/* -------------------------------------------------------------
 * 5. Drawer Tab (الدرج والسيولة النقدية)
 * ------------------------------------------------------------- */
function DrawerTab() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [formError, setFormError] = useState("");

  const params = useMemo(() => cleanParams({ from, to, page, limit: 10 }), [from, to, page]);
  const query = useDrawerReport(params);

  const apply = (event) => {
    event.preventDefault();
    if (from && to && from > to) {
      setFormError("تاريخ البداية يجب أن يسبق تاريخ النهاية");
      return;
    }
    setFormError("");
    setPage(1);
    query.refetch();
  };

  const report = query.data;
  const byClass = report?.breakdowns?.byAccountingClass || [];

  return (
    <section className="fr-section" aria-label="تقرير الدرج والسيولة">
      <RangeFilters from={from} to={to} onFrom={setFrom} onTo={setTo} onApply={apply} loading={query.isFetching} />
      {formError && (
        <p className="fr-error" role="alert">
          {formError}
        </p>
      )}
      <AsyncState loading={query.isLoading} error={query.error} onRetry={query.refetch} empty={false}>
        <QualityBanner dataQuality={report?.dataQuality} failedSources={report?.failedSources} />
        <SummaryGrid
          summary={{
            totalShifts: report?.summary?.totalShifts,
            totalCashIn: report?.summary?.cashIn,
            cashOut: report?.summary?.cashOut,
          }}
        />
        <div className="fr-table-section">
          <div className="fr-table-section-head">
            <h3 className="fr-sub-heading">💵 سجل حركات الخزينة والدرج</h3>
          </div>
          <DataTable
            columns={["الوردية", "الاتجاه", "المبلغ", "البيان والسبب", "التوقيت"]}
            rows={(report?.items || []).map((row, index) => ({
              key: row.id || index,
              cells: [
                row.sequenceNo ?? row.shiftId ?? "—",
                <span
                  key="dir"
                  className={`fr-dir-pill ${row.direction === "IN" ? "dir-in" : "dir-out"}`}
                >
                  {translateTerm(row.direction)}
                </span>,
                <MoneyCell key="a" value={row.amount ?? row.total} />,
                row.description || row.notes || row.sourceType || "—",
                row.recordedAt ? new Date(row.recordedAt).toLocaleString("ar-EG") : rowDate(row),
              ],
            }))}
          />
        </div>
        <ServerPagination meta={report?.pageMeta} onPageChange={setPage} disabled={query.isFetching} label="حركة" />

        <div className="fr-table-section">
          <div className="fr-table-section-head">
            <h3 className="fr-sub-heading">📁 تصنيف الحركات حسب الفئة المحاسبية</h3>
          </div>
          <DataTable
            columns={["الفئة المحاسبية", "عدد الحركات", "إجمالي المبالغ"]}
            rows={byClass.map((row, index) => ({
              key: row.accountingClass || index,
              cells: [
                translateTerm(row.accountingClass || row.class),
                row.count ?? row.transactions ?? "—",
                <MoneyCell key="t" value={row.total ?? row.amount} />,
              ],
            }))}
          />
        </div>
      </AsyncState>
    </section>
  );
}

/* -------------------------------------------------------------
 * 6. Suppliers Tab (الموردين والمديونيات)
 * ------------------------------------------------------------- */
function SuppliersTab() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [page, setPage] = useState(1);
  const [formError, setFormError] = useState("");

  const params = useMemo(
    () => cleanParams({ from, to, supplierId: supplierId.trim() || undefined, page, limit: 10 }),
    [from, to, supplierId, page],
  );
  const query = useSupplierReport(params);

  const apply = (event) => {
    event.preventDefault();
    if (from && to && from > to) {
      setFormError("تاريخ البداية يجب أن يسبق تاريخ النهاية");
      return;
    }
    const trimmed = supplierId.trim();
    const result = supplierReportFilterSchema.safeParse(
      cleanParams({ from, to, supplierId: trimmed || undefined }),
    );
    if (!result.success) {
      setFormError(firstReportFormError(result));
      return;
    }
    setFormError("");
    setPage(1);
    query.refetch();
  };

  const report = query.data;
  const topDebtors = report?.breakdowns?.topDebtors || [];
  const recentEntries = report?.breakdowns?.recentEntries || [];

  return (
    <section className="fr-section" aria-label="تقرير الموردين">
      <RangeFilters
        from={from}
        to={to}
        onFrom={setFrom}
        onTo={setTo}
        onApply={apply}
        loading={query.isFetching}
        extra={
          <Input
            label="معرف المورد (اختياري)"
            placeholder="كود المورد"
            value={supplierId}
            onChange={(event) => setSupplierId(event.target.value)}
          />
        }
      />
      {formError && (
        <p className="fr-error" role="alert">
          {formError}
        </p>
      )}
      <AsyncState loading={query.isLoading} error={query.error} onRetry={query.refetch} empty={false}>
        <QualityBanner dataQuality={report?.dataQuality} failedSources={report?.failedSources} />
        <SummaryGrid summary={report?.summary} />
        <div className="fr-table-section">
          <div className="fr-table-section-head">
            <h3 className="fr-sub-heading">🤝 حسابات وأرصدة الموردين</h3>
          </div>
          <DataTable
            columns={["المورد", "الدين المستحق له", "المستحق منه", "صافي الرصيد"]}
            rows={(report?.items || []).map((row, index) => ({
              key: row.supplierId || row.id || index,
              cells: [
                row.supplierName || row.name || "—",
                <MoneyCell key="d" value={row.debtBalance ?? row.totalDebt} />,
                <MoneyCell key="r" value={row.receivableBalance ?? row.totalReceivable} />,
                <MoneyCell key="t" value={row.total ?? row.balance} />,
              ],
            }))}
          />
        </div>
        <ServerPagination meta={report?.pageMeta} onPageChange={setPage} disabled={query.isFetching} label="حساب" />

        <div className="fr-table-section">
          <div className="fr-table-section-head">
            <h3 className="fr-sub-heading">⚠️ أعلى الموردين مديونية</h3>
          </div>
          <DataTable
            columns={["اسم المورد", "إجمالي المديونية المستحقة"]}
            rows={topDebtors.map((row, index) => ({
              key: row.supplierId || index,
              cells: [
                row.supplierName || row.name || "—",
                <MoneyCell key="d" value={row.debtBalance ?? row.totalDebt ?? row.total} />,
              ],
            }))}
          />
        </div>

        <div className="fr-table-section">
          <div className="fr-table-section-head">
            <h3 className="fr-sub-heading">🧾 أحدث قيود وفواتير الموردين</h3>
          </div>
          <DataTable
            columns={["المورد", "نوع القيد", "المبلغ", "التاريخ"]}
            rows={recentEntries.map((row, index) => ({
              key: row.id || index,
              cells: [
                row.supplierName || row.name || "—",
                translateTerm(row.kind || row.type),
                <MoneyCell key="a" value={row.amount ?? row.total} />,
                row.occurredOn || rowDate(row),
              ],
            }))}
          />
        </div>
      </AsyncState>
    </section>
  );
}

/* -------------------------------------------------------------
 * 7. Main Component
 * ------------------------------------------------------------- */
export default function FinancialReportsPage() {
  const [tab, setTab] = useState("overview");
  const permissions = useAuthStore((state) => state.permissions);
  const canRead = can(permissions, "reports.read");

  return (
    <div className="fr-page" dir="rtl">
      <PageHeader
        title="مركز التقارير والقرارات الذكية"
        breadcrumbs={["الإدارة", "التقارير والقرارات المالية"]}
      />

      {!canRead ? (
        <p className="fr-error" role="alert">
          عرض التقارير يتطلب صلاحية reports.read.
        </p>
      ) : (
        <>
          <div className="fr-tabs-bar" role="tablist" aria-label="أقسام التقارير">
            {TABS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={tab === entry.id}
                className={`fr-tab-btn ${tab === entry.id ? "active" : ""}`}
                onClick={() => setTab(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </div>

          <div className="fr-tab-content">
            {tab === "overview" && <OverviewTab />}
            {tab === "sales" && <SalesTab />}
            {tab === "inventory" && <InventoryTab />}
            {tab === "drawer" && <DrawerTab />}
            {tab === "suppliers" && <SuppliersTab />}
          </div>
        </>
      )}
    </div>
  );
}
