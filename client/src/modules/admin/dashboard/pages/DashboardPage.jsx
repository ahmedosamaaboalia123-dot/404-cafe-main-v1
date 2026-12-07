import { useState, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell
} from "recharts";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock3,
  Coffee,
  Flame,
  Plus,
  RefreshCw,
  ShoppingBag,
  Table2,
  TrendingDown,
  TrendingUp,
  Truck,
  Utensils,
  Wallet,
  ArrowUpRight
} from "lucide-react";
import { queryKeys } from "@/api/queryKeys";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { useAuthStore } from "@/store/authStore";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import { dashboardApi } from "../api/dashboard.api";
import "./DashboardPage.css";

const money = new Intl.NumberFormat("ar-EG", {
  style: "currency",
  currency: "EGP",
  maximumFractionDigits: 0
});

const number = new Intl.NumberFormat("ar-EG");
const value = (input) => (input == null ? "—" : number.format(input));
const stamp = (input) =>
  input
    ? new Date(input).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })
    : null;

const CHANNEL_COLORS = {
  DINE_IN: "#8b5e34", // Coffee Brown
  TAKEAWAY: "#2563eb", // Vibrant Blue
  DELIVERY: "#10b981" // Emerald Green
};

const CHANNEL_LABELS = {
  DINE_IN: "صالة",
  TAKEAWAY: "تيك أواي",
  DELIVERY: "أونلاين ودليفري"
};

// Tooltip مخصص وأنيق للرسم البياني
function CustomSalesTooltip({ active, payload, label }) {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className="dash-chart-tooltip" dir="rtl">
        <span className="dash-chart-tooltip__label">{label}</span>
        <strong className="dash-chart-tooltip__val">
          {money.format(data.sales || data.netSales || 0)}
        </strong>
        {data.orders != null && (
          <span className="dash-chart-tooltip__sub">
            {data.orders} طلب مكتمل
          </span>
        )}
      </div>
    );
  }
  return null;
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const employee = useAuthStore((s) => s.employee);
  const [chartView, setChartView] = useState("HOURLY"); // HOURLY | WEEKLY

  const period = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());

  const query = useQuery({
    queryKey: queryKeys.dashboard.screen({ period }),
    queryFn: () => dashboardApi.screen({ period }),
    staleTime: 45_000,
    refetchInterval: 60_000
  });

  // تحديث حي فوري للوحة التحكم عبر قنوات السوكيت
  useRealtimeRoom({
    scope: "dashboard",
    rooms: ["admin:orders", "admin:tables", "admin:drawer"],
    onEvent: () => {
      query.refetch();
    }
  });

  const data = query.data;
  const summary = data?.summary;
  const orders = summary?.orders;
  const tables = summary?.tables;
  const drawer = summary?.drawer;
  const comparison = data?.comparison;

  // حساب نسبة مقارنة المبيعات مع الأمس
  const salesDiff = useMemo(() => {
    const todayNet = Number(orders?.netSales || 0);
    const yesterdayNet = Number(comparison?.netSales || 0);
    if (!yesterdayNet) return null;
    const diff = ((todayNet - yesterdayNet) / yesterdayNet) * 100;
    return Math.round(diff);
  }, [orders?.netSales, comparison?.netSales]);

  // نسبة إشغال الطاولات
  const occupancyRate = useMemo(() => {
    const total = tables?.total || 0;
    const occupied = tables?.occupied || 0;
    if (!total) return 0;
    return Math.min(100, Math.round((occupied / total) * 100));
  }, [tables?.total, tables?.occupied]);

  // إجمالي الطلبات النشطة
  const activeOrdersCount = useMemo(() => {
    return (
      (orders?.confirmed || 0) +
      (orders?.preparing || 0) +
      (orders?.ready || 0) +
      (orders?.outForDelivery || 0)
    );
  }, [orders]);

  // بيانات الرسم البياني للساعات
  const hourlyChartData = useMemo(() => {
    const rawHourly = orders?.hourlySales || [];
    if (rawHourly.length > 0) {
      return rawHourly;
    }
    // بيانات إرشادية في بداية اليوم إذا لم تكتمل فواتير بعد
    return [
      { hour: "09:00", sales: 0, orders: 0 },
      { hour: "12:00", sales: 0, orders: 0 },
      { hour: "15:00", sales: 0, orders: 0 },
      { hour: "18:00", sales: 0, orders: 0 },
      { hour: "21:00", sales: 0, orders: 0 },
      { hour: "00:00", sales: 0, orders: 0 }
    ];
  }, [orders?.hourlySales]);

  // بيانات المبيعات الأسبوعية
  const weeklyChartData = useMemo(() => {
    const list = data?.weeklyTrends || [];
    if (list.length > 0) {
      return list.map((item) => ({
        label: item.period?.slice(5) || item.period,
        sales: item.netSales,
        orders: item.orders
      }));
    }
    return [];
  }, [data?.weeklyTrends]);

  // بيانات الدونات لقنوات البيع
  const channelPieData = useMemo(() => {
    const dist = orders?.channelDistribution;
    const dineInTotal = Number(dist?.DINE_IN?.total || 0);
    const takeawayTotal = Number(dist?.TAKEAWAY?.total || 0);
    const deliveryTotal = Number(dist?.DELIVERY?.total || 0);
    const sum = dineInTotal + takeawayTotal + deliveryTotal;

    if (sum === 0) {
      return [
        { name: "صالة", key: "DINE_IN", value: 1, total: 0, percentage: 0, isPlaceholder: true }
      ];
    }

    return [
      {
        name: "صالة",
        key: "DINE_IN",
        value: dineInTotal,
        total: dineInTotal,
        count: dist?.DINE_IN?.count || 0,
        percentage: Math.round((dineInTotal / sum) * 100)
      },
      {
        name: "تيك أواي",
        key: "TAKEAWAY",
        value: takeawayTotal,
        total: takeawayTotal,
        count: dist?.TAKEAWAY?.count || 0,
        percentage: Math.round((takeawayTotal / sum) * 100)
      },
      {
        name: "أونلاين ودليفري",
        key: "DELIVERY",
        value: deliveryTotal,
        total: deliveryTotal,
        count: dist?.DELIVERY?.count || 0,
        percentage: Math.round((deliveryTotal / sum) * 100)
      }
    ].filter((item) => item.value > 0);
  }, [orders?.channelDistribution]);

  const activeShift = drawer?.activeShift;

  const todayDateString = new Intl.DateTimeFormat("ar-EG", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric"
  }).format(new Date());

  return (
    <div className="dashboard-exec" dir="rtl">
      {/* الترويسة التنفيذية */}
      <div className="dash-exec-header">
        <div className="dash-exec-header__left">
          <div className="dash-exec-greeting">
            <h1>مرحباً، {employee?.name || "المدير"} 👋</h1>
            <p className="dash-exec-subtitle">
              لوحة القيادة التنفيذية • {todayDateString}
            </p>
          </div>
          {activeShift ? (
            <span className="dash-shift-badge dash-shift-badge--open" title="الوردية الحالية في الدرج">
              <span className="dash-shift-dot" />
              الوردية #{activeShift.shiftNo} (مفتوحة)
            </span>
          ) : (
            <span className="dash-shift-badge dash-shift-badge--none">
              <span className="dash-shift-dot dash-shift-dot--gray" />
              الوردية مغلقة
            </span>
          )}
        </div>

        <div className="dash-exec-header__actions">
          {data?.generatedAt && (
            <span className="dash-sync-stamp">
              آخر مزامنة: {stamp(data.generatedAt)}
            </span>
          )}
          <button
            type="button"
            className="dash-btn-refresh"
            onClick={() => query.refetch()}
            disabled={query.isFetching}
            title="تحديث البيانات الآن"
          >
            <RefreshCw size={15} className={query.isFetching ? "is-spinning" : ""} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {query.isLoading && (
        <div className="dash-loading-card">
          <RefreshCw className="is-spinning" size={26} />
          <span>جاري تحميل بيانات لوحة التحكم التنفيذية...</span>
        </div>
      )}

      {query.isError && (
        <div className="dash-error-card" role="alert">
          <AlertTriangle size={20} />
          <span>{query.error?.message || "تعذر تحميل لوحة التحكم، يرجى المحاولة مرة أخرى."}</span>
          <button type="button" onClick={() => query.refetch()}>
            إعادة المحاولة
          </button>
        </div>
      )}

      {data && (
        <div className="dash-exec-body">
          {/* شريط المؤشرات الـ 4 الحيوية (KPI Row) */}
          <div className="dash-kpi-row">
            {/* بطاقة المبيعات */}
            <article className="dash-kpi-card dash-kpi-card--gold">
              <div className="dash-kpi-top">
                <span className="dash-kpi-title">صافي مبيعات اليوم</span>
                <span className="dash-kpi-icon">
                  <Banknote size={20} />
                </span>
              </div>
              <strong className="dash-kpi-val tabular-nums">
                {orders?.netSales == null ? "0 ج.م" : money.format(orders.netSales)}
              </strong>
              <div className="dash-kpi-footer">
                {salesDiff != null ? (
                  <span
                    className={`dash-kpi-diff ${salesDiff >= 0 ? "dash-kpi-diff--up" : "dash-kpi-diff--down"}`}
                  >
                    {salesDiff >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
                    {salesDiff >= 0 ? `+${salesDiff}%` : `${salesDiff}%`} مقارنة بالأمس
                  </span>
                ) : (
                  <span className="dash-kpi-note">
                    {comparison?.netSales ? `أمس: ${money.format(comparison.netSales)}` : "أول يوم تسجيلي"}
                  </span>
                )}
              </div>
            </article>

            {/* بطاقة الطلبات والإنتاجية */}
            <article className="dash-kpi-card dash-kpi-card--blue">
              <div className="dash-kpi-top">
                <span className="dash-kpi-title">الطلبات المكتملة</span>
                <span className="dash-kpi-icon">
                  <ShoppingBag size={20} />
                </span>
              </div>
              <strong className="dash-kpi-val tabular-nums">
                {value(orders?.completedToday)} <small style={{ fontSize: "14px", fontWeight: 600 }}>طلب</small>
              </strong>
              <div className="dash-kpi-footer">
                <span className="dash-kpi-note">
                  متوسط الفاتورة:{" "}
                  <strong>
                    {orders?.averageTicket ? money.format(orders.averageTicket) : "—"}
                  </strong>
                </span>
              </div>
            </article>

            {/* بطاقة إشغال الصالة */}
            <article className="dash-kpi-card dash-kpi-card--emerald">
              <div className="dash-kpi-top">
                <span className="dash-kpi-title">إشغال الصالة</span>
                <span className="dash-kpi-icon">
                  <Table2 size={20} />
                </span>
              </div>
              <strong className="dash-kpi-val tabular-nums">
                {occupancyRate}% <small style={{ fontSize: "14px", fontWeight: 600 }}>إشغال</small>
              </strong>
              <div className="dash-kpi-footer">
                <span className="dash-kpi-note">
                  {value(tables?.occupied)} مشغولة • {value(tables?.empty)} شاغرة من {value(tables?.total)}
                </span>
              </div>
            </article>

            {/* بطاقة قيد التشغيل المباشر */}
            <article className="dash-kpi-card dash-kpi-card--amber">
              <div className="dash-kpi-top">
                <span className="dash-kpi-title">العمليات الحالية</span>
                <span className="dash-kpi-icon">
                  <Flame size={20} />
                </span>
              </div>
              <strong className="dash-kpi-val tabular-nums">
                {activeOrdersCount} <small style={{ fontSize: "14px", fontWeight: 600 }}>طلب نشط</small>
              </strong>
              <div className="dash-kpi-footer">
                <span className="dash-kpi-note">
                  {orders?.preparing || 0} تحضير • {orders?.ready || 0} جاهز • {orders?.outForDelivery || 0} بالطريق
                </span>
              </div>
            </article>
          </div>

          {/* قسم الرسوم البيانية التفاعلية (Visual Analytics) */}
          <div className="dash-charts-grid">
            {/* المخطط الكبير: مسار المبيعات والنشاط */}
            <section className="dash-card dash-card--sales-chart">
              <div className="dash-card-header">
                <div>
                  <h2 className="dash-card-title">مسار المبيعات وساعات الذروة</h2>
                  <span className="dash-card-subtitle">
                    {chartView === "HOURLY"
                      ? "تدفق الإيرادات على مدار ساعات اليوم"
                      : "إجمالي المبيعات خلال الأيام الماضية"}
                  </span>
                </div>
                <div className="dash-chart-toggle">
                  <button
                    type="button"
                    className={`dash-chart-tab ${chartView === "HOURLY" ? "active" : ""}`}
                    onClick={() => setChartView("HOURLY")}
                  >
                    اليوم (ساعات)
                  </button>
                  <button
                    type="button"
                    className={`dash-chart-tab ${chartView === "WEEKLY" ? "active" : ""}`}
                    onClick={() => setChartView("WEEKLY")}
                  >
                    أسبوعي
                  </button>
                </div>
              </div>

              <div className="dash-chart-canvas">
                <ResponsiveContainer width="100%" height={260}>
                  {chartView === "HOURLY" ? (
                    <AreaChart
                      data={hourlyChartData}
                      margin={{ top: 15, right: 10, left: 10, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#8b5e34" stopOpacity={0.4} />
                          <stop offset="95%" stopColor="#8b5e34" stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
                      <XAxis
                        dataKey="hour"
                        stroke="#9ca3af"
                        fontSize={11}
                        tickLine={false}
                        axisLine={{ stroke: "#e5e7eb" }}
                      />
                      <YAxis
                        stroke="#9ca3af"
                        fontSize={11}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => `${v}`}
                      />
                      <Tooltip content={<CustomSalesTooltip />} />
                      <Area
                        type="monotone"
                        dataKey="sales"
                        stroke="#8b5e34"
                        strokeWidth={2.5}
                        fillOpacity={1}
                        fill="url(#salesGrad)"
                      />
                    </AreaChart>
                  ) : (
                    <AreaChart
                      data={weeklyChartData}
                      margin={{ top: 15, right: 10, left: 10, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="weekGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#2563eb" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#2563eb" stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
                      <XAxis
                        dataKey="label"
                        stroke="#9ca3af"
                        fontSize={11}
                        tickLine={false}
                        axisLine={{ stroke: "#e5e7eb" }}
                      />
                      <YAxis
                        stroke="#9ca3af"
                        fontSize={11}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => `${v}`}
                      />
                      <Tooltip content={<CustomSalesTooltip />} />
                      <Area
                        type="monotone"
                        dataKey="sales"
                        stroke="#2563eb"
                        strokeWidth={2.5}
                        fillOpacity={1}
                        fill="url(#weekGrad)"
                      />
                    </AreaChart>
                  )}
                </ResponsiveContainer>
              </div>
            </section>

            {/* المخطط الدائري: توزيع قنوات البيع */}
            <section className="dash-card dash-card--channel-donut">
              <div className="dash-card-header">
                <div>
                  <h2 className="dash-card-title">توزيع قنوات البيع</h2>
                  <span className="dash-card-subtitle">نسبة إيرادات القنوات اليوم</span>
                </div>
              </div>

              <div className="dash-donut-container">
                <div className="dash-donut-wrapper">
                  <ResponsiveContainer width={170} height={170}>
                    <PieChart>
                      <Pie
                        data={channelPieData}
                        cx="50%"
                        cy="50%"
                        innerRadius={52}
                        outerRadius={76}
                        paddingAngle={3}
                        dataKey="value"
                      >
                        {channelPieData.map((entry) => (
                          <Cell
                            key={`cell-${entry.key}`}
                            fill={CHANNEL_COLORS[entry.key] || "#cbd5e1"}
                          />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="dash-donut-center">
                    <span className="dash-donut-center-label">الإجمالي</span>
                    <strong className="dash-donut-center-val">
                      {money.format(orders?.netSales || 0)}
                    </strong>
                  </div>
                </div>

                {/* مفتاح القنوات */}
                <div className="dash-channel-legend">
                  {Object.entries(CHANNEL_LABELS).map(([chKey, chLabel]) => {
                    const chData = orders?.channelDistribution?.[chKey];
                    const chTotal = Number(chData?.total || 0);
                    const netTotal = Number(orders?.netSales || 0);
                    const pct = netTotal > 0 ? Math.round((chTotal / netTotal) * 100) : 0;

                    return (
                      <div className="dash-legend-item" key={chKey}>
                        <div className="dash-legend-start">
                          <span
                            className="dash-legend-dot"
                            style={{ backgroundColor: CHANNEL_COLORS[chKey] }}
                          />
                          <span className="dash-legend-name">{chLabel}</span>
                        </div>
                        <div className="dash-legend-end">
                          <span className="dash-legend-pct">{pct}%</span>
                          <span className="dash-legend-amt">{money.format(chTotal)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          </div>

          {/* شبكة العمليات والقرارات السريعة (2 Columns) */}
          <div className="dash-split-grid">
            {/* العمود الأيمن: نبض الصالة والخدمات */}
            <div className="dash-card">
              <div className="dash-card-header">
                <div>
                  <h3 className="dash-card-title">نشاط الصالة والخدمات</h3>
                  <span className="dash-card-subtitle">الطلبات ونداءات الويتر المباشرة</span>
                </div>
                <Link to="/admin/orders/tables" className="dash-card-link">
                  <span>خريطة الصالة</span>
                  <ArrowUpRight size={14} />
                </Link>
              </div>

              <div className="dash-hall-overview">
                <div className="dash-hall-stat">
                  <div className="dash-hall-stat-icon dash-hall-stat-icon--tables">
                    <Table2 size={20} />
                  </div>
                  <div>
                    <strong>{value(tables?.occupied)} / {value(tables?.total)}</strong>
                    <small>طاولة مشغولة الآن</small>
                  </div>
                </div>

                <div className="dash-hall-stat">
                  <div className="dash-hall-stat-icon dash-hall-stat-icon--waiter">
                    <Utensils size={20} />
                  </div>
                  <div>
                    <strong>{value(summary?.services?.open || 0)}</strong>
                    <small>طلب خدمة / استدعاء ويتر</small>
                  </div>
                </div>

                <div className="dash-hall-stat">
                  <div className="dash-hall-stat-icon dash-hall-stat-icon--delivery">
                    <Truck size={20} />
                  </div>
                  <div>
                    <strong>{value(orders?.outForDelivery || 0)}</strong>
                    <small>طلبات خارجة للتوصيل</small>
                  </div>
                </div>
              </div>
            </div>

            {/* العمود الأيسر: سلامة الخزينة والوردية + التنبيهات */}
            <div className="dash-card">
              <div className="dash-card-header">
                <div>
                  <h3 className="dash-card-title">الخزينة والتنبيهات الإدارية</h3>
                  <span className="dash-card-subtitle">سلامة العمليات وملاحظات المتابعة</span>
                </div>
                <Link to="/admin/drawer" className="dash-card-link">
                  <span>الخزينة والدرج</span>
                  <ArrowUpRight size={14} />
                </Link>
              </div>

              {/* بطاقة الخزنة المدمجة */}
              <div className="dash-drawer-row">
                <div className="dash-drawer-info">
                  <span className="dash-drawer-label">الوردية الحالية:</span>
                  <strong>
                    {activeShift
                      ? `وردية #${activeShift.shiftNo} (مفتوحة منذ ${new Date(activeShift.openedAt).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })})`
                      : "لا توجد وردية مفتوحة حالياً"}
                  </strong>
                </div>
                <button
                  type="button"
                  className="dash-drawer-btn"
                  onClick={() => navigate("/admin/drawer")}
                >
                  <Wallet size={14} />
                  <span>{activeShift ? "تسليم الوردية" : "فتح وردية"}</span>
                </button>
              </div>

              {/* التنبيهات الإدارية الهامة */}
              <div className="dash-alerts-box">
                {(data.alerts || []).length > 0 ? (
                  data.alerts.map((alert) => (
                    <div className="dash-alert-row" key={alert.type}>
                      <AlertTriangle size={16} className="dash-alert-icon" />
                      <span className="dash-alert-text">{alert.message}</span>
                      <b className="dash-alert-count tabular-nums">{value(alert.count)}</b>
                    </div>
                  ))
                ) : (
                  <div className="dash-clean-state">
                    <CheckCircle2 size={22} className="dash-clean-icon" />
                    <div>
                      <strong>جميع العمليات تسير بانتظام</strong>
                      <p>لا توجد أي تأخيرات أو تنبيهات تشغيلية تحتاج تدخل الإدارة.</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* شريط الملاحة السريعة (Quick Jump Bar) */}
          <div className="dash-quick-nav">
            <span className="dash-quick-nav-label">اختصارات سريعة:</span>
            <div className="dash-quick-links">
              <Link to="/admin/orders/tables" className="dash-quick-pill">
                <Table2 size={15} />
                <span>خريطة الطاولات</span>
              </Link>
              <Link to="/admin/preparation" className="dash-quick-pill">
                <Coffee size={15} />
                <span>شاشة المطبخ KDS</span>
              </Link>
              <Link to="/admin/orders/online" className="dash-quick-pill">
                <Truck size={15} />
                <span>طلبات الأونلاين</span>
              </Link>
              <Link to="/admin/orders/takeaway" className="dash-quick-pill">
                <ShoppingBag size={15} />
                <span>طلبات التيك أواي</span>
              </Link>
              <Link to="/admin/drawer" className="dash-quick-pill">
                <Wallet size={15} />
                <span>الخزينة والدرج</span>
              </Link>
              <Link to="/admin/reports" className="dash-quick-pill">
                <TrendingUp size={15} />
                <span>التقارير المالية</span>
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
