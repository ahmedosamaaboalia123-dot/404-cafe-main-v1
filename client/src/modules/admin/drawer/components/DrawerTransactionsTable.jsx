import React, { useState } from 'react';
import { Filter, Printer, Search, Wallet } from 'lucide-react';
import { formatDrawerDate, money } from './drawerUtils';
import ThermalMovementVoucher from './ThermalMovementVoucher';
import { ServerPagination } from '@/shared/components';

const PAYMENT_BADGES = {
  CASH: { label: 'كاش', cls: 'badge-cash', bg: '#dcfce7', color: '#15803d' },
  CARD: { label: 'بطاقة بنكية', cls: 'badge-card', bg: '#dbeafe', color: '#1d4ed8' },
  INSTAPAY: { label: 'إنستاباي', cls: 'badge-instapay', bg: '#f3e8ff', color: '#7e22ce' },
  WALLET: { label: 'محفظة', cls: 'badge-wallet', bg: '#fef3c7', color: '#b45309' }
};

const CLASS_LABELS = {
  ORDER_PAYMENT: 'سداد طلب',
  ORDER_REFUND: 'استرجاع طلب',
  EXPENSE: 'مصروف نثريات',
  SUPPLIES: 'خامات ومستلزمات',
  MAINTENANCE: 'صيانة وإصلاحات',
  UTILITIES: 'فواتير ومرافق',
  HOSPITALITY: 'بوفيه وضيافة',
  SUPPLIER_DEBT_PAYMENT: 'سداد مورد',
  SUPPLIER_RECEIVABLE_COLLECTION: 'تحصيل مورد',
  FLOAT_REFILL: 'تغذية سيولة',
  SAFE_DROP: 'توريد للخزينة',
  DELIVERY_CASH: 'توصيل',
  MANUAL: 'تسوية يدوية',
  OTHER_INCOME: 'إيراد متنوع'
};

export default function DrawerTransactionsTable({
  transactions,
  shift = {},
  filters = {},
  onFilterChange,
  limit = 10,
  onLimitChange,
  pageMeta,
  onPageChange,
  disabled = false
}) {
  const [selectedVoucherTx, setSelectedVoucherTx] = useState(null);
  const items = Array.isArray(transactions) ? transactions : transactions?.items || [];

  return (
    <section className="drawer-card" style={{ borderRadius: 0, width: '100%', maxWidth: '100%', minWidth: 0, overflow: 'hidden' }}>
      {/* Top Controls: Title, Search, Filters, Page Size Selector */}
      <div
        className="drawer-table-toolbar"
        style={{
          display: 'flex',
          flexWrap: 'nowrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          marginBottom: '10px',
          overflowX: 'auto',
          paddingBottom: '4px'
        }}
      >
        <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 800, whiteSpace: 'nowrap', flexShrink: 0 }}>
          سجل الحركات المالية للوردية
        </h3>

        {/* Filters & Page Size Selector */}
        <div style={{ display: 'flex', flexWrap: 'nowrap', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {/* Direction Filter */}
          {onFilterChange && (
            <select
              aria-label="تصفية الاتجاه"
              value={filters.direction || ''}
              onChange={(e) => onFilterChange({ ...filters, direction: e.target.value || undefined })}
              style={{
                height: '32px',
                padding: '0 8px',
                fontSize: '11px',
                border: '1px solid #d1d5db',
                borderRadius: 0,
                background: '#fff'
              }}
            >
              <option value="">كافة الاتجاهات (وارد وصادر)</option>
              <option value="IN">وارد (+)</option>
              <option value="OUT">صادر (-)</option>
            </select>
          )}

          {/* Payment Method Filter (DRW-U08) */}
          {onFilterChange && (
            <select
              aria-label="تصفية قناة الدفع"
              value={filters.paymentMethod || ''}
              onChange={(e) => onFilterChange({ ...filters, paymentMethod: e.target.value || undefined })}
              style={{
                height: '32px',
                padding: '0 8px',
                fontSize: '11px',
                border: '1px solid #d1d5db',
                borderRadius: 0,
                background: '#fff'
              }}
            >
              <option value="">كافة قنوات الدفع</option>
              <option value="CASH">كاش (نقدية)</option>
              <option value="CARD">بطاقة بنكية (فيزا)</option>
              <option value="INSTAPAY">إنستاباي (InstaPay)</option>
              <option value="WALLET">محفظة إلكترونية</option>
            </select>
          )}

          {/* Search Input */}
          {onFilterChange && (
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <input
                type="text"
                placeholder="بحث في البيان..."
                value={filters.search || ''}
                onChange={(e) => onFilterChange({ ...filters, search: e.target.value || undefined })}
                style={{
                  height: '32px',
                  padding: '0 24px 0 8px',
                  fontSize: '11px',
                  border: '1px solid #d1d5db',
                  borderRadius: 0,
                  width: '130px'
                }}
              />
              <Search size={12} style={{ position: 'absolute', right: '6px', color: '#9ca3af' }} />
            </div>
          )}

          {/* Page Size Selector (DRW-U15) */}
          {onLimitChange && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px' }}>
              <label htmlFor="tx-page-size" style={{ color: '#4b5563' }}>عرض:</label>
              <select
                id="tx-page-size"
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
                <option value={10}>10 حركات</option>
                <option value={25}>25 حركة</option>
                <option value={50}>50 حركة</option>
                <option value={100}>100 حركة</option>
              </select>
            </div>
          )}
        </div>
      </div>

      {/* High Density Table with Sticky Header (DRW-U05) and Sticky First Column (DRW-U14) */}
      <div className="drawer-table-scroll" style={{ borderRadius: 0, overflowX: 'auto', width: '100%', maxWidth: '100%', display: 'block', WebkitOverflowScrolling: 'touch' }}>
        <table style={{ width: '100%', minWidth: '850px', borderCollapse: 'collapse', borderRadius: 0 }}>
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
                #
              </th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>التاريخ والوقت</th>
              <th style={{ padding: '0 8px', textAlign: 'center' }}>الاتجاه</th>
              <th style={{ padding: '0 8px', textAlign: 'center' }}>قناة الدفع</th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>التصنيف</th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>البيان</th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>المبلغ</th>
              <th style={{ padding: '0 8px', textAlign: 'right' }}>الرصيد بعد الحركة</th>
              <th style={{ padding: '0 8px', textAlign: 'center' }}>السند</th>
            </tr>
          </thead>
          <tbody>
            {items.length ? (
              items.map((item, idx) => {
                const isIn = item.direction === 'IN' || item.type === 'SALES' || item.type === 'COLLECTION';
                const method = (item.paymentMethod || 'CASH').toUpperCase();
                const badgeInfo = PAYMENT_BADGES[method] || { label: method, bg: '#f1f5f9', color: '#334155' };
                const classLabel = CLASS_LABELS[item.accountingClass] || item.accountingClass || item.sourceType || '—';

                return (
                  <tr
                    key={item.id || item._id || idx}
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
                      {item.sequenceNo != null ? `#${item.sequenceNo}` : `${idx + 1}`}
                    </td>
                    <td style={{ padding: '0 8px', fontVariantNumeric: 'tabular-nums', fontSize: '11.5px' }}>
                      {formatDrawerDate(item.recordedAt || item.createdAt)}
                    </td>
                    <td style={{ padding: '0 8px', textAlign: 'center' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '2px 6px',
                          fontSize: '10.5px',
                          fontWeight: 700,
                          color: isIn ? '#15803d' : '#b91c1c',
                          background: isIn ? '#dcfce7' : '#fee2e2',
                          borderRadius: 0
                        }}
                      >
                        {isIn ? 'وارد (+)' : 'صادر (-)'}
                      </span>
                    </td>
                    <td style={{ padding: '0 8px', textAlign: 'center' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '2px 6px',
                          fontSize: '10.5px',
                          fontWeight: 700,
                          background: badgeInfo.bg,
                          color: badgeInfo.color,
                          borderRadius: 0
                        }}
                      >
                        {badgeInfo.label}
                      </span>
                    </td>
                    <td style={{ padding: '0 8px', fontSize: '11.5px' }}>{classLabel}</td>
                    <td style={{ padding: '0 8px', fontSize: '11.5px', maxWidth: '200px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {item.description || item.reason || '—'}
                    </td>
                    <td
                      style={{
                        padding: '0 8px',
                        fontVariantNumeric: 'tabular-nums',
                        fontWeight: 700,
                        color: isIn ? '#15803d' : '#b91c1c'
                      }}
                    >
                      <bdi className="bidi-money" dir="ltr" style={{ unicodeBidi: 'isolate', direction: 'ltr' }}>
                        {isIn ? '+' : '-'}
                        {money.format(Number(item.amount || 0))}
                      </bdi>
                    </td>
                    <td style={{ padding: '0 8px', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                      <bdi className="bidi-money" dir="ltr" style={{ unicodeBidi: 'isolate', direction: 'ltr' }}>
                        {item.balanceAfter != null ? money.format(Number(item.balanceAfter)) : '—'}
                      </bdi>
                    </td>
                    <td style={{ padding: '0 8px', textAlign: 'center' }}>
                      <button
                        type="button"
                        onClick={() => setSelectedVoucherTx(item)}
                        title="طباعة سند نقدية 80mm"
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
                        <Printer size={12} /> سند
                      </button>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan="9" style={{ padding: '32px 16px', textAlign: 'center', color: '#6b7280', fontSize: '12px' }}>
                  <div className="drawer-empty-state" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                    <Wallet size={36} color="#806e62" strokeWidth={1.5} />
                    <p style={{ margin: 0, fontWeight: 700, fontSize: '13px', color: '#4b2f22' }}>
                      الوردية جديدة — لا توجد حركات نقدية مسجلة حتى الآن
                    </p>
                    <p style={{ margin: 0, fontSize: '11px', color: '#806e62' }}>
                      لا توجد حركات مسجلة تطابق محددات البحث الحالية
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
            label="حركة"
          />
        </div>
      )}

      {/* Modal for 80mm Thermal Movement Voucher */}
      {selectedVoucherTx && (
        <ThermalMovementVoucher
          transaction={selectedVoucherTx}
          shift={shift}
          onClose={() => setSelectedVoucherTx(null)}
        />
      )}
    </section>
  );
}
