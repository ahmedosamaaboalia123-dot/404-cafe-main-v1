import React from 'react';
import './AuditTableSkeleton.css';

/**
 * AUD-U18: Zero-CLS Audit Table Skeleton Component
 * Prevents Cumulative Layout Shift and visual flickering during data queries and filter changes.
 * Strictly formatted with 38px accounting rows and 0px sharp geometry.
 */
export default function AuditTableSkeleton({ rowCount = 10, tab = 'events' }) {
  const isOrders = tab === 'orders';
  const rows = Array.from({ length: rowCount }, (_, i) => i);

  return (
    <div className="audit-table-wrap audit-skeleton-wrap" aria-busy="true" aria-label="جاري تحميل سجل الرقابة...">
      <table className={isOrders ? 'orders-audit-table audit-skeleton-table' : 'audit-table audit-skeleton-table'}>
        <thead>
          <tr>
            {isOrders ? (
              <>
                <th className="col-order-no">رقم الطلب</th>
                <th className="col-action">الإجراء المحاسبي</th>
                <th className="col-type">النوع</th>
                <th className="col-table">الطاولة</th>
                <th className="col-actor">الكاشير / الفاعل</th>
                <th className="col-time">التوقيت</th>
                <th className="col-items-count">الأصناف</th>
                <th className="col-total">الإجمالي</th>
                <th className="col-severity">الحالة</th>
                <th className="col-actions">إجراءات</th>
              </>
            ) : (
              <>
                <th scope="col">رقم</th>
                <th scope="col">اسم الحدث</th>
                <th scope="col">القسم</th>
                <th scope="col">الموظف المسؤول</th>
                <th scope="col">التاريخ والوقت</th>
                <th scope="col">الحالة والخطورة</th>
                <th scope="col">الإجراء</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((rowIdx) => (
            <tr key={rowIdx} className="audit-skeleton-row">
              {isOrders ? (
                <>
                  <td><div className="skeleton-box skeleton-box--short" /></td>
                  <td><div className="skeleton-box skeleton-box--medium" /></td>
                  <td><div className="skeleton-box skeleton-box--badge" /></td>
                  <td><div className="skeleton-box skeleton-box--short" /></td>
                  <td><div className="skeleton-box skeleton-box--actor" /></td>
                  <td><div className="skeleton-box skeleton-box--time" /></td>
                  <td><div className="skeleton-box skeleton-box--short" /></td>
                  <td><div className="skeleton-box skeleton-box--short" /></td>
                  <td><div className="skeleton-box skeleton-box--badge" /></td>
                  <td><div className="skeleton-box skeleton-box--actions" /></td>
                </>
              ) : (
                <>
                  <td><div className="skeleton-box skeleton-box--no" /></td>
                  <td><div className="skeleton-box skeleton-box--title" /></td>
                  <td><div className="skeleton-box skeleton-box--badge" /></td>
                  <td><div className="skeleton-box skeleton-box--actor" /></td>
                  <td><div className="skeleton-box skeleton-box--time" /></td>
                  <td><div className="skeleton-box skeleton-box--badge" /></td>
                  <td><div className="skeleton-box skeleton-box--btn" /></td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
