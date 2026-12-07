import React, { Fragment, useState } from 'react';
import { ShoppingBag, Eye, Calendar, DollarSign, User } from 'lucide-react';
import ActorAvatarBadge from './ActorAvatarBadge';
import AuditSeverityBadge from './AuditSeverityBadge';
import AuditStatusBadge from './AuditStatusBadge';
import AuditEmptyState from './AuditEmptyState';
import { formatCairoDateTime } from '@/shared/utils/dateTimeFormatter';
import './OrdersAuditTab.css';

/**
 * AUD-U10 & AUD-U09: Dedicated Orders Audit Tab Table View
 * Ultra-dense ERP table with 38px accounting row height, 0px sharp aesthetics,
 * tabular-nums formatting, and instant items modal trigger button.
 */
export default function OrdersAuditTab({
  items = [],
  onViewItems,
  onPrintReceipt,
  onViewDetails,
  expandedId,
  onToggleExpand,
  hasActiveFilters = false,
  onResetFilters
}) {
  if (!items || items.length === 0) {
    return (
      <AuditEmptyState
        activeTab="orders"
        hasActiveFilters={hasActiveFilters}
        onReset={onResetFilters}
      />
    );
  }

  return (
    <div className="orders-audit-table-wrap">
      <table className="orders-audit-table" aria-label="سجل حركات الطلبات والمبيعات">
        <thead>
          <tr>
            <th scope="col" className="col-order-no">رقم الطلب</th>
            <th scope="col" className="col-action">الإجراء المحاسبي</th>
            <th scope="col" className="col-type">النوع</th>
            <th scope="col" className="col-table">الطاولة</th>
            <th scope="col" className="col-actor">الكاشير / الفاعل</th>
            <th scope="col" className="col-time">التوقيت</th>
            <th scope="col" className="col-items-count">الأصناف</th>
            <th scope="col" className="col-total">الإجمالي</th>
            <th scope="col" className="col-severity">الحالة</th>
            <th scope="col" className="col-actions">إجراءات</th>
          </tr>
        </thead>
        <tbody>
          {items.map((event) => {
            const isExpanded = expandedId === event.id;
            const snapshot = event.entity?.snapshot || {};
            const orderNo = snapshot.orderNo ?? event.metadataSafe?.orderNo ?? '—';
            const orderType = snapshot.orderType || event.metadataSafe?.orderType || '—';
            const tableName = snapshot.table?.name || event.metadataSafe?.table || 'سفري';
            const total = snapshot.financials?.total ?? event.metadataSafe?.initialTotal ?? event.metadataSafe?.paidAmount ?? 0;
            const itemsCount = snapshot.items?.length ?? event.metadataSafe?.itemsCount ?? 0;
            const { dateStr, timeStr, fullStr } = formatCairoDateTime(event.occurredAt);

            const typeLabel =
              orderType === 'DINE_IN' ? 'صالة' :
              orderType === 'TAKEAWAY' ? 'تيك أواي' :
              orderType === 'DELIVERY' ? 'توصيل' : orderType;

            return (
              <Fragment key={event.id}>
                <tr className={isExpanded ? 'order-row--expanded' : undefined}>
                  {/* 1. Order Number */}
                  <td className="tabular-nums font-bold text-accent">
                    #{orderNo}
                  </td>

                  {/* 2. Action */}
                  <td className="order-action-cell">
                    <span className="order-action-title">{event.eventLabel || event.action}</span>
                  </td>

                  {/* 3. Type */}
                  <td>
                    <AuditStatusBadge status={orderType} customLabel={typeLabel} />
                  </td>

                  {/* 4. Table */}
                  <td>{tableName}</td>

                  {/* 5. Actor / Cashier */}
                  <td>
                    <ActorAvatarBadge actor={event.actor} />
                  </td>

                  {/* 6. Cairo Timestamp */}
                  <td className="tabular-nums" title={fullStr}>
                    <span className="order-time-text">{timeStr}</span>
                    <span className="order-date-text">{dateStr}</span>
                  </td>

                  {/* 7. Items Count */}
                  <td className="tabular-nums text-center">
                    {itemsCount}
                  </td>

                  {/* 8. Total Amount */}
                  <td className="tabular-nums font-semibold">
                    {Number(total).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م
                  </td>

                  {/* 9. Severity / Result */}
                  <td>
                    <AuditSeverityBadge severity={event.severity} result={event.result} />
                  </td>

                  {/* 10. Actions (AUD-U09: Quick Items View & AUD-F04: Receipt Print) */}
                  <td className="order-actions-cell">
                    {snapshot.items && snapshot.items.length > 0 && (
                      <button
                        type="button"
                        className="order-quick-items-btn"
                        onClick={() => onViewItems(snapshot)}
                        title="استعراض قائمة الأصناف والأسعار"
                      >
                        📋 الأصناف
                      </button>
                    )}
                    {snapshot.items && snapshot.items.length > 0 && onPrintReceipt && (
                      <button
                        type="button"
                        className="order-quick-print-btn"
                        onClick={() => onPrintReceipt(snapshot)}
                        title="إعادة طباعة إيصال الفاتورة الحرارية (80mm)"
                      >
                        🖨️ طباعة
                      </button>
                    )}
                    {onViewDetails && (
                      <button
                        type="button"
                        className="order-details-modal-btn"
                        onClick={() => onViewDetails(event)}
                        title="فتح نافذة التفاصيل الكاملة"
                      >
                        عرض
                      </button>
                    )}
                  </td>
                </tr>

                {/* Expanded Details Row */}
                {isExpanded && (
                  <tr className="order-detail-expanded-row">
                    <td colSpan={10}>
                      <div className="order-expanded-panel">
                        <div className="order-expanded-grid">
                          <div>
                            <strong>رقم الفاتورة / الحدث:</strong> {event.eventNo}
                          </div>
                          <div>
                            <strong>معرف النظام:</strong> <span className="tabular-nums">{event.id}</span>
                          </div>
                          {snapshot.cashier?.name && (
                            <div>
                              <strong>الكاشير المسؤول:</strong> {snapshot.cashier.name}
                            </div>
                          )}
                          {snapshot.paymentMethod && (
                            <div>
                              <strong>طريقة السداد:</strong> {snapshot.paymentMethod}
                            </div>
                          )}
                          {event.metadataSafe?.reason && (
                            <div className="order-expanded-reason">
                              <strong>السبب المسجل:</strong> {event.metadataSafe.reason}
                            </div>
                          )}
                        </div>

                        {snapshot.items && (
                          <div className="order-expanded-cta">
                            <button
                              type="button"
                              className="order-full-modal-trigger"
                              onClick={() => onViewItems(snapshot)}
                            >
                              فتح نافذة تفاصيل الأصناف المحاسبية بالكامل
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
