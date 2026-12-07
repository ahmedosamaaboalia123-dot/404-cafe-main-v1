import { formatDecimal } from "@/shared/utils/decimal";

const money = (value) => `${formatDecimal(value || 0, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;

const STATUS_TEXT = {
  OPEN: "مفتوحة",
  CLOSING: "جاري الإغلاق",
  CLOSED: "مغلقة",
  CANCELLED: "ملغاة"
};

const ITEM_STATUS_TEXT = {
  CONFIRMED: "جاري التحضير",
  PREPARING: "جاري التحضير",
  READY: "جاهز",
  CANCELLED: "ملغي"
};

export default function TableSessionSheet({ payload }) {
  if (!payload) return <p className="print-sheet__empty">لا توجد بيانات جلسة طاولة متاحة للطباعة.</p>;

  const { session = {}, order = null, items = [], printedAt } = payload;

  return (
    <>
      <section className="print-sheet__doc print-sheet__doc--table" dir="rtl">
        <header className="print-sheet__head">
          <div className="print-sheet__brand">404 COFFEE</div>
          <div className="print-sheet__sub">طلب جلسة صالة</div>
          <h1 className="print-sheet__title" style={{ margin: "4pt 0 0" }}>
            طاولة رقم {session.tableNumber ?? "—"}
          </h1>
        </header>

        <dl className="print-sheet__meta">
          <div>
            <span className="label">رقم الطاولة:</span>
            <span className="value print-sheet__num">{session.tableNumber ?? "—"}</span>
          </div>
          <div>
            <span className="label">رقم الطلب:</span>
            <span className="value print-sheet__num">{order?.orderNumber || "—"}</span>
          </div>
          <div>
            <span className="label">رقم الجلسة:</span>
            <span className="value print-sheet__num">{session.sessionNumber || "—"}</span>
          </div>
          <div>
            <span className="label">عدد الضيوف:</span>
            <span className="value print-sheet__num">{session.guestCount || 1}</span>
          </div>
          <div>
            <span className="label">حالة الجلسة:</span>
            <span className="value">{STATUS_TEXT[session.status] || session.status || "—"}</span>
          </div>
          <div>
            <span className="label">وقت الفتح:</span>
            <span className="value">
              {session.openedAt ? new Date(session.openedAt).toLocaleString("ar-EG") : "—"}
            </span>
          </div>
          <div>
            <span className="label">وقت الطباعة:</span>
            <span className="value">
              {printedAt
                ? new Date(printedAt).toLocaleString("ar-EG")
                : new Date().toLocaleString("ar-EG")}
            </span>
          </div>
        </dl>

        <section className="print-sheet__block">
          <h2 className="print-sheet__title">تفاصيل الأصناف المطلوبة</h2>
          <table className="print-sheet__table">
            <thead>
              <tr>
                <th>#</th>
                <th>الصنف</th>
                <th>الحجم</th>
                <th>الكمية</th>
                <th>سعر الوحدة</th>
                <th>الإجمالي</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, index) => (
                <tr key={`${item.productName}-${index}`}>
                  <td className="print-sheet__num">{index + 1}</td>
                  <td>
                    {item.productName || "—"}
                    {item.roundNumber ? ` (جولة ${item.roundNumber})` : ""}
                  </td>
                  <td>{item.sizeName || "—"}</td>
                  <td className="print-sheet__num">×{item.quantity ?? 1}</td>
                  <td className="print-sheet__num">{money(item.unitSellingPrice)}</td>
                  <td className="print-sheet__num">{money(item.lineSubtotal)}</td>
                  <td>{ITEM_STATUS_TEXT[item.status] || item.status || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!items.length && <p className="print-sheet__empty">لا توجد أصناف على هذه الجلسة.</p>}
        </section>

        <section className="print-sheet__totals">
          <div className="print-sheet__row">
            <span>المجموع الفرعي:</span>
            <span className="print-sheet__num">{money(order?.subtotal || order?.total)}</span>
          </div>
          {Number(order?.discount) > 0 && (
            <div className="print-sheet__row">
              <span>الخصم:</span>
              <span className="print-sheet__num">-{money(order.discount)}</span>
            </div>
          )}
          {Number(order?.tax) > 0 && (
            <div className="print-sheet__row">
              <span>الضريبة:</span>
              <span className="print-sheet__num">+{money(order.tax)}</span>
            </div>
          )}
          <div className="print-sheet__row print-sheet__row--total">
            <span>إجمالي الفاتورة:</span>
            <span className="print-sheet__num">{money(order?.total)}</span>
          </div>
          <div className="print-sheet__row">
            <span>المسدد:</span>
            <span className="print-sheet__num">{money(order?.paidAmount || 0)}</span>
          </div>
          <div className="print-sheet__row print-sheet__row--balance">
            <span>المتبقي المطلوب سداده:</span>
            <span className="print-sheet__num">{money(order?.balanceDue)}</span>
          </div>
        </section>

        <footer className="print-sheet__footer">
          <p>404 كافيه — إيتاي البارود. نسعد بخدمتكم دائماً ☕</p>
        </footer>
      </section>
    </>
  );
}
