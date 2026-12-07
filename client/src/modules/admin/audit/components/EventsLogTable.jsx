import React, { Fragment } from 'react';
import AuditSeverityBadge from './AuditSeverityBadge';
import ActorAvatarBadge from './ActorAvatarBadge';
import AuditEmptyState from './AuditEmptyState';
import { ENTITY_LABELS, auditDetailRows } from '../adapters/audit.labels';
import { formatCairoDateTime } from '@/shared/utils/dateTimeFormatter';
import { useAuditEvent } from '../hooks/useAuditQueries';
import './EventsLogTable.css';

function AuditTime({ value }) {
  const { dateStr, timeStr, fullStr } = formatCairoDateTime(value);
  return (
    <time dateTime={value || undefined} title={fullStr} className="audit-row-time tabular-nums">
      <span className="audit-time__date">{dateStr}</span>
      <span className="audit-time__clock">{timeStr}</span>
    </time>
  );
}

function AuditEventDetails({ event, onViewItems, onViewDiffModal }) {
  const details = useAuditEvent(event.id);
  const full = details.data?.event || event;
  const rows = auditDetailRows(full);
  const orderSnapshot = full.entity?.snapshot;
  const hasChanges = Boolean(full.changesSafe && Object.keys(full.changesSafe).length > 0);

  return (
    <div className="audit-event-full" id={'audit-details-' + event.id}>
      {details.isLoading && <p className="audit-muted">جاري تحميل تفاصيل الحدث المتقدمة...</p>}
      {details.isError && (
        <p className="audit-error" role="alert">
          {details.error?.response?.data?.messageAr || 'تعذر تحميل تفاصيل الحدث.'}{' '}
          <button type="button" onClick={() => details.refetch()} className="audit-retry-btn">
            إعادة المحاولة
          </button>
        </p>
      )}
      <dl className="audit-event-grid">
        <div className="audit-grid-item">
          <dt>نوع الحدث</dt>
          <dd>{full.eventLabel || full.eventType}</dd>
        </div>
        <div className="audit-grid-item">
          <dt>السجل المتأثر</dt>
          <dd>
            {ENTITY_LABELS[full.entity?.type] || full.entity?.type || 'سجل بالنظام'}
            {full.entity?.id ? ` (${full.entity.id})` : ''}
            {full.entity?.snapshot?.name ? ` · ${full.entity.snapshot.name}` : ''}
          </dd>
        </div>
        {full.actor?.employeeCode && (
          <div className="audit-grid-item">
            <dt>كود الموظف الفاعل</dt>
            <dd className="tabular-nums">{full.actor.employeeCode}</dd>
          </div>
        )}
        {full.actor?.roleName && (
          <div className="audit-grid-item">
            <dt>الدور الوظيفي للفاعل</dt>
            <dd>{full.actor.roleName}</dd>
          </div>
        )}
        {rows.map((row, index) => (
          <div key={row.label + index} className="audit-grid-item">
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>

      <div className="audit-event-detail-actions">
        {orderSnapshot && (
          <button
            type="button"
            className="audit-modal-trigger-btn"
            onClick={() => onViewItems(orderSnapshot)}
          >
            📋 فتح تفاصيل أصناف وقائمة الطلب الكاملة
          </button>
        )}
        {hasChanges && onViewDiffModal && (
          <button
            type="button"
            className="audit-diff-trigger-btn"
            onClick={() => onViewDiffModal(full)}
          >
            🔄 عرض مقارنة الفروقات (قبل / بعد)
          </button>
        )}
      </div>

      {!details.isLoading && !details.isError && rows.length === 0 && (
        <p className="audit-muted">لا توجد تفاصيل إضافية مسجّلة لهذا الحدث.</p>
      )}
    </div>
  );
}

function AuditEventRow({
  event,
  expanded,
  onToggle,
  onViewItems,
  onViewDetailsModal,
  onViewDiffModal
}) {
  const isOrder = event.entity?.type === 'Order' || event.module === 'ORDERS';
  const orderSnapshot = event.entity?.snapshot;
  const hasChanges = Boolean(event.changesSafe && Object.keys(event.changesSafe).length > 0);

  return (
    <Fragment>
      <tr className={expanded ? 'audit-row--expanded' : undefined}>
        <td className="audit-row-number tabular-nums">{event.eventNo || '—'}</td>
        <td className="audit-row-event">
          <strong>{event.eventLabel || event.eventType}</strong>
        </td>
        <td>
          <span className="audit-module-badge">{event.moduleLabel || event.module}</span>
        </td>
        <td>
          <ActorAvatarBadge actor={event.actor} />
        </td>
        <td>
          <AuditTime value={event.occurredAt} />
        </td>
        <td>
          <AuditSeverityBadge severity={event.severity} result={event.result} />
        </td>
        <td className="audit-actions-cell">
          {isOrder && orderSnapshot && (
            <button
              type="button"
              className="audit-items-btn"
              onClick={() => onViewItems(orderSnapshot)}
              title="عرض أصناف الطلب"
            >
              الأصناف
            </button>
          )}
          {hasChanges && onViewDiffModal && (
            <button
              type="button"
              className="audit-diff-btn"
              onClick={() => onViewDiffModal(event)}
              title="عرض مقارنة التغييرات"
            >
              فروقات
            </button>
          )}
          {onViewDetailsModal && (
            <button
              type="button"
              className="audit-details-modal-btn"
              onClick={() => onViewDetailsModal(event)}
              title="فتح نافذة التفاصيل الكاملة"
            >
              عرض
            </button>
          )}
        </td>
      </tr>
      {expanded && (
        <tr className="audit-detail-row">
          <td colSpan={7}>
            <AuditEventDetails
              event={event}
              onViewItems={onViewItems}
              onViewDiffModal={onViewDiffModal}
            />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

/**
 * AUD-C17: Modular Decomposed Events Log Table
 * Provides sticky header, sharp 0px rows, and rich action buttons.
 */
export default function EventsLogTable({
  items = [],
  expandedId,
  onToggleExpand,
  onViewItems,
  onViewDetailsModal,
  onViewDiffModal,
  onResetFilters,
  hasActiveFilters = false
}) {
  if (items.length === 0) {
    return (
      <AuditEmptyState
        onReset={onResetFilters}
        hasActiveFilters={hasActiveFilters}
        activeTab="events"
      />
    );
  }

  return (
    <div className="audit-table-wrap" tabIndex={0} role="region" aria-label="جدول سجل الأحداث">
      <table className="audit-table">
        <caption className="audit-sr-only">الأحداث المسجلة ومن نفذها وتوقيتها ونتيجتها</caption>
        <thead>
          <tr>
            {['رقم', 'اسم الحدث', 'القسم', 'الموظف المسؤول', 'التاريخ والوقت', 'الحالة والخطورة', 'الإجراء'].map((label) => (
              <th key={label} scope="col">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <AuditEventRow
              key={item.id}
              event={item}
              expanded={expandedId === item.id}
              onToggle={() => onToggleExpand(item.id)}
              onViewItems={onViewItems}
              onViewDetailsModal={onViewDetailsModal}
              onViewDiffModal={onViewDiffModal}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
