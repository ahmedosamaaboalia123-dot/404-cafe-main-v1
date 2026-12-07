import { PrintPortal, usePrintSheet } from '@/shared/components';
import { formatDrawerDate, money } from './drawerUtils';

function VoucherSheet({ transaction, shift }) {
  const isIn =
    transaction.direction === 'IN' ||
    ['PAYIN', 'SALES', 'COLLECTION'].includes(transaction.type);
  const typeLabel = isIn ? 'سند قبض نقدية (PAY-IN)' : 'سند صرف نقدية (PAY-OUT)';
  const seqNo = transaction.sequenceNo != null ? transaction.sequenceNo : 1;
  const voucherNo = `VCH-${String(shift.shiftNo || '0000').replace(/^\D+/, '')}-${String(seqNo).padStart(4, '0')}`;

  return (
    <section className="print-sheet thermal-voucher-sheet" dir="rtl" aria-label={`سند نقدية ${voucherNo}`}>
      <div className="print-sheet__doc">
        <header className="print-sheet__head">
          <div className="print-sheet__brand">404 COFFEE</div>
          <div className="print-sheet__sub">الفرع الرئيسي</div>
          <div className="print-sheet__title thermal-voucher-sheet__type" data-direction={isIn ? 'in' : 'out'}>{typeLabel}</div>
          <div className="print-sheet__num thermal-voucher-sheet__reference">رقم السند: <strong>{voucherNo}</strong></div>
          <div className="print-sheet__num thermal-voucher-sheet__date">{formatDrawerDate(transaction.recordedAt || transaction.createdAt)}</div>
        </header>

        <table className="print-sheet__table">
          <tbody>
            <tr><td>الوردية</td><td className="print-sheet__num">{shift.shiftNo || '—'}</td></tr>
            <tr><td>التصنيف</td><td>{transaction.accountingClass || transaction.sourceType || '—'}</td></tr>
            <tr><td>طريقة الدفع</td><td>{transaction.paymentMethod || 'CASH'}</td></tr>
            <tr><td>البيان</td><td>{transaction.description || '—'}</td></tr>
            {transaction.reason && <tr><td>التبرير / السبب</td><td>{transaction.reason}</td></tr>}
            {transaction.balanceAfter != null && <tr><td>الرصيد بعده</td><td className="print-sheet__num">{money.format(Number(transaction.balanceAfter))}</td></tr>}
          </tbody>
        </table>

        <div className="thermal-voucher-sheet__amount"><div className="print-sheet__num">{isIn ? '+' : '-'} {money.format(Number(transaction.amount || 0))}</div></div>
        <div className="thermal-voucher-sheet__signatures">
          <div>توقيع الكاشير: .......................................</div>
          <div>{isIn ? 'توقيع المودع / المسلّم: .......................................' : 'توقيع المستلم / المعتمد: .......................................'}</div>
        </div>
        <footer className="print-sheet__footer">سند نقدية صادر من نظام 404 كافيه</footer>
      </div>
    </section>
  );
}

/** 80mm cash movement voucher, rendered from one sheet for preview and print. */
export default function ThermalMovementVoucher({ transaction, shift = {}, onClose }) {
  const printSheet = usePrintSheet();
  if (!transaction) return null;
  const sheet = <VoucherSheet transaction={transaction} shift={shift} />;

  return (
    <>
      <div className="voucher-modal-overlay" role="presentation">
        <div className="voucher-modal-container" role="dialog" aria-modal="true" aria-label="سند حركة نقدية">
          {sheet}
          <div className="voucher-modal-actions no-print">
            <button type="button" onClick={printSheet.print}>طباعة السند (80mm)</button>
            {onClose && <button type="button" onClick={onClose}>إغلاق</button>}
          </div>
        </div>
      </div>
      <PrintPortal owner={printSheet.owner} persistent={printSheet.persistent}>{sheet}</PrintPortal>
    </>
  );
}
