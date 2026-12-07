import React from 'react';
import { History, Printer } from 'lucide-react';
import { formatDrawerDate, money } from './drawerUtils';
import { ServerPagination } from '@/shared/components';

const STATUS_LABELS = {
  OPEN: 'مفتوح (نشط)',
  CLOSING: 'قيد الإغلاق',
  CLOSED: 'مغلق'
};

const RECONCILIATION_LABELS = {
  MATCHED: 'مطابق (0.00)',
  SHORTAGE: 'عجز نقدي',
  SURPLUS: 'زيادة نقدية',
  PENDING: 'معلق'
};

export default function DrawerHistoryTable({
  history,
  pageMeta,
  onPageChange,
  limit = 10,
  onLimitChange,
  onPrintShift,
  renderPrintShift,
  disabled = false
}) {
  const items = Array.isArray(history) ? history : history?.items || [];

  return (
    <section className="drawer-card" style={{ borderRadius: 0, width: '100%', maxWidth: '100%', minWidth: 0, overflow: 'hidden' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'nowrap',
          gap: '12px',
          marginBottom: '10px',
          overflowX: 'auto',
          paddingBottom: '4px'
        }}
      >
        <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 800, whiteSpace: 'nowrap', flexShrink: 0 }}>
          سجل أرشيف الأدراج والورديات السابقة
        </h3>

        {/* Page Size Selector (DRW-U15) */}
        {onLimitChange && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', flexShrink: 0, whiteSpace: 'nowrap' }}>
            <label htmlFor="history-page-size" style={{ color: '#4b5563' }}>عرض:</label>
            <select
              id="history-page-size"
              value={limit}
              onChange={(e) => onLimitChange(Number(e.target.value))}
              style={{
                height: '32px',
                padding: '0 6px',
                fontSize: '11px',
                border: '1px solid #d1d5db',
                borderRadius: 0,
                background: '#fff'
              }}
            >
              <option value={10}>10 ورديات</option>
              <option value={25}>25 وردية</option>
              <option value={50}>50 وردية</option>
              <option value={100}>100 وردية</option>
            </select>
          </div>
        )}
      </div>

      <div className="drawer-table-scroll" style={{ borderRadius: 0, overflowX: 'auto', width: '100%', maxWidth: '100%', display: 'block', WebkitOverflowScrolling: 'touch' }}>
        <table style={{ width: '100%', minWidth: '950px', borderCollapse: 'collapse', borderRadius: 0 }}>
          <thead style={{ position: 'sticky', top: 0, zIndex: 3, background: '#4b2f22', color: '#fff' }}>
            <tr style={{ height: '38px' }}>
              <th
                style={{
                  position: 'sticky',
                  right: 0,
                  zIndex: 4,
                  background: '#4b2f22',
                  color: '#fff',
                  padding: '0 8px',
                  textAlign: 'right',
                  boxShadow: '-2px 0 4px rgba(0,0,0,0.1)'
                }}
              >
                رقم الوردية
              </th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>وقت الفتح</th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>وقت الإغلاق</th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>الافتتاحي</th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>الوارد (كاش)</th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>المنصرف (كاش)</th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>المتوقع</th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>الفعلي بالجرد</th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>فرق المطابقة</th>
              <th style={{ padding: '0 8px', textAlign: 'center' }}>الحالة</th>
              <th style={{ padding: '0 8px', textAlign: 'center' }}>التقرير</th>
            </tr>
          </thead>
          <tbody>
            {items.length ? (
              items.map((row, idx) => {
                const isClosed = row.status === 'CLOSED';
                const opening = Number(row.openingBalance || 0);
                const cashIn = Number(row.totalCashIn || 0);
                const cashOut = Number(row.totalCashOut || 0);
                const expected = Number(row.expectedClosingBalance || 0);
                const actual = row.actualClosingBalance != null ? Number(row.actualClosingBalance) : null;
                const diff = row.reconciliationDifference != null ? Number(row.reconciliationDifference) : null;
                const reconStatus = row.reconciliationStatus;

                return (
                  <tr
                    key={row.id || row._id || idx}
                    style={{
                      height: '38px',
                      borderBottom: '1px solid #f1ede8',
                      background: idx % 2 === 0 ? '#ffffff' : '#faf8f6'
                    }}
                  >
                    {/* Sticky First Column (DRW-U14) */}
                    <td
                      style={{
                        position: 'sticky',
                        right: 0,
                        zIndex: 2,
                        background: idx % 2 === 0 ? '#ffffff' : '#faf8f6',
                        padding: '0 8px',
                        fontVariantNumeric: 'tabular-nums',
                        fontWeight: 700,
                        boxShadow: '-2px 0 4px rgba(0,0,0,0.05)'
                      }}
                    >
                      {row.shiftNo || `#${row.id || row._id}`}
                    </td>
                    <td style={{ padding: '0 8px', fontVariantNumeric: 'tabular-nums', fontSize: '11.5px' }}>
                      {formatDrawerDate(row.openedAt)}
                    </td>
                    <td style={{ padding: '0 8px', fontVariantNumeric: 'tabular-nums', fontSize: '11.5px' }}>
                      {row.closedAt ? formatDrawerDate(row.closedAt) : '—'}
                    </td>
                    <td style={{ padding: '0 8px', fontVariantNumeric: 'tabular-nums' }}>
                      {money.format(opening)}
                    </td>
                    <td style={{ padding: '0 8px', fontVariantNumeric: 'tabular-nums', color: '#15803d', fontWeight: 600 }}>
                      {money.format(cashIn)}
                    </td>
                    <td style={{ padding: '0 8px', fontVariantNumeric: 'tabular-nums', color: '#b91c1c', fontWeight: 600 }}>
                      {money.format(cashOut)}
                    </td>
                    <td style={{ padding: '0 8px', fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>
                      {money.format(expected)}
                    </td>
                    <td style={{ padding: '0 8px', fontVariantNumeric: 'tabular-nums' }}>
                      {actual != null ? money.format(actual) : '—'}
                    </td>
                    <td style={{ padding: '0 8px', fontVariantNumeric: 'tabular-nums' }}>
                      {isClosed && diff !== null ? (
                        <span
                          className={`drawer-status ${reconStatus === 'MATCHED' ? 'matched' : reconStatus === 'SHORTAGE' ? 'shortage' : reconStatus === 'SURPLUS' ? 'surplus' : ''}`}
                          style={{
                            display: 'inline-block',
                            padding: '2px 6px',
                            fontSize: '11px',
                            fontWeight: 700,
                            borderRadius: 0,
                            color: diff === 0 ? '#15803d' : diff < 0 ? '#b91c1c' : '#b45309',
                            background: diff === 0 ? '#dcfce7' : diff < 0 ? '#fee2e2' : '#fef3c7'
                          }}
                        >
                          <bdi className="bidi-money" dir="ltr" style={{ unicodeBidi: 'isolate', direction: 'ltr' }}>
                            {diff > 0 ? `+${money.format(diff)}` : diff < 0 ? `(${money.format(Math.abs(diff))})` : money.format(diff)}
                          </bdi>{' '}
                          ({RECONCILIATION_LABELS[reconStatus] || reconStatus || '—'})
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td style={{ padding: '0 8px', textAlign: 'center' }}>
                      <span
                        className={`drawer-status ${row.status === 'OPEN' ? 'open' : 'closed'}`}
                        style={{
                          display: 'inline-block',
                          padding: '2px 6px',
                          fontSize: '10.5px',
                          fontWeight: 700,
                          borderRadius: 0,
                          background: row.status === 'OPEN' ? '#dcfce7' : '#f1f5f9',
                          color: row.status === 'OPEN' ? '#15803d' : '#475569'
                        }}
                      >
                        {STATUS_LABELS[row.status] || row.status || 'مغلق'}
                      </span>
                    </td>
                    <td style={{ padding: '0 8px', textAlign: 'center' }}>
                      {renderPrintShift ? (
                        renderPrintShift(row.id || row._id)
                      ) : (
                        <button
                          type="button"
                          onClick={() => onPrintShift && onPrintShift(row.id || row._id)}
                          title="طباعة تقرير الوردية"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                            padding: '2px 8px',
                            fontSize: '11px',
                            fontWeight: 700,
                            backgroundColor: '#f3f4f6',
                            border: '1px solid #d1d5db',
                            borderRadius: 0,
                            cursor: 'pointer'
                          }}
                        >
                          <Printer size={12} /> طباعة
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan="11" style={{ padding: '32px 16px', textAlign: 'center', color: '#6b7280', fontSize: '12px' }}>
                  <div className="drawer-empty-state" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                    <History size={36} color="#806e62" strokeWidth={1.5} />
                    <p style={{ margin: 0, fontWeight: 700, fontSize: '13px', color: '#4b2f22' }}>
                      لا توجد ورديات سابقة مسجلة في الأرشيف
                    </p>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {pageMeta && onPageChange && (
        <div style={{ marginTop: '10px' }}>
          <ServerPagination
            meta={pageMeta}
            onPageChange={onPageChange}
            disabled={disabled}
            label="وردية"
          />
        </div>
      )}
    </section>
  );
}
