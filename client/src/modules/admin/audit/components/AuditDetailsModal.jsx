import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, ShieldAlert, Cpu, User, Database, ArrowLeftRight, Printer } from 'lucide-react';
import { formatCairoDateTime } from '@/shared/utils/dateTimeFormatter';
import AuditSeverityBadge from './AuditSeverityBadge';
import ActorAvatarBadge from './ActorAvatarBadge';
import DiffViewerModal from './DiffViewerModal';
import OrderInvoicePrint from './OrderInvoicePrint';
import './AuditDetailsModal.css';

/**
 * AUD-C06: Dedicated Audit Details Portal Modal
 * High-density industrial ERP design, zero radius, zero z-index trap.
 */
export default function AuditDetailsModal({ event, onClose }) {
  const [showDiff, setShowDiff] = useState(false);
  const [showPrint, setShowPrint] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !showDiff && !showPrint) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, showDiff, showPrint]);

  if (!event) return null;

  const { dateStr, timeStr } = formatCairoDateTime(event.occurredAt);
  const actor = event.actor || {};
  const entity = event.entity || {};
  const metadata = event.metadataSafe || {};
  const device = metadata.device || {};
  const orderSnapshot = entity.snapshot || metadata.orderSnapshot || null;
  const hasChanges = Boolean(event.changesSafe && Object.keys(event.changesSafe).length > 0);

  return createPortal(
    <div
      className="audit-details-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-details-title"
    >
      <div className="audit-details-card" onClick={(e) => e.stopPropagation()} dir="rtl">
        {/* Header */}
        <header className="audit-details-header">
          <div className="audit-details-header__title-wrap">
            <ShieldAlert size={20} className="audit-details-header__icon" />
            <div>
              <div className="audit-details-header__top-row">
                <span className="audit-details-event-no tabular-nums">#{event.eventNo || '—'}</span>
                <h2 id="audit-details-title" className="audit-details-title">
                  {event.eventLabel || event.eventType || event.action}
                </h2>
                <AuditSeverityBadge severity={event.severity} result={event.result} />
              </div>
              <p className="audit-details-subtitle">
                {dateStr} · {timeStr} بتوقيت القاهرة · القسم: <strong>{event.moduleLabel || event.module}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            className="audit-details-close-btn"
            onClick={onClose}
            aria-label="إغلاق تفاصيل الحدث"
          >
            <X size={20} />
          </button>
        </header>

        {/* Action Toolbar */}
        <div className="audit-details-actions-bar">
          {hasChanges && (
            <button
              type="button"
              className="audit-details-btn audit-details-btn--diff"
              onClick={() => setShowDiff(true)}
            >
              <ArrowLeftRight size={14} />
              <span>مقارنة الفروقات والتغييرات المرئية</span>
            </button>
          )}

          {orderSnapshot && (
            <button
              type="button"
              className="audit-details-btn audit-details-btn--print"
              onClick={() => setShowPrint(true)}
            >
              <Printer size={14} />
              <span>معاينة وطباعة الفاتورة الحرارية</span>
            </button>
          )}
        </div>

        {/* Body Content */}
        <div className="audit-details-body">
          {/* Grid Layout */}
          <div className="audit-details-grid">
            {/* Actor Card */}
            <div className="audit-details-box">
              <div className="audit-details-box__header">
                <User size={15} />
                <h3>المسؤول والفاعل (Actor Snapshot)</h3>
              </div>
              <div className="audit-details-box__content">
                <div className="audit-actor-row">
                  <ActorAvatarBadge actor={actor} />
                  <div className="audit-actor-meta">
                    <strong className="audit-actor-name">{actor.name || 'مجهول'}</strong>
                    <span className="audit-actor-sub">
                      {actor.roleName ? `الدور: ${actor.roleName}` : 'نوع: ' + (actor.type || 'EMPLOYEE')}
                      {actor.employeeCode ? ` · كود: ${actor.employeeCode}` : ''}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Entity Card */}
            <div className="audit-details-box">
              <div className="audit-details-box__header">
                <Database size={15} />
                <h3>الكيان المتأثر (Target Entity)</h3>
              </div>
              <div className="audit-details-box__content">
                <div className="audit-kv-row">
                  <span className="audit-kv-label">نوع الكيان:</span>
                  <span className="audit-kv-val font-bold">{entity.typeLabel || entity.type || '—'}</span>
                </div>
                <div className="audit-kv-row">
                  <span className="audit-kv-label">معرف الكيان:</span>
                  <code className="audit-kv-code tabular-nums">{entity.id || '—'}</code>
                </div>
                {entity.snapshot?.name && (
                  <div className="audit-kv-row">
                    <span className="audit-kv-label">اسم السجل:</span>
                    <span className="audit-kv-val">{entity.snapshot.name}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Technical Traceability */}
            <div className="audit-details-box audit-details-box--full">
              <div className="audit-details-box__header">
                <Cpu size={15} />
                <h3>البصمة الفنية وسلسلة التتبع (Traceability & Device Fingerprint)</h3>
              </div>
              <div className="audit-details-box__content">
                <div className="audit-tech-grid tabular-nums">
                  <div className="audit-tech-item">
                    <span className="audit-tech-label">معرف الارتباط (Correlation ID):</span>
                    <code className="audit-tech-val">{event.correlationId || '—'}</code>
                  </div>
                  <div className="audit-tech-item">
                    <span className="audit-tech-label">معرف الطلب (Request ID):</span>
                    <code className="audit-tech-val">{event.requestId || '—'}</code>
                  </div>
                  <div className="audit-tech-item">
                    <span className="audit-tech-label">عنوان IP:</span>
                    <span className="audit-tech-val">{device.ip || event.ip || '—'}</span>
                  </div>
                  <div className="audit-tech-item">
                    <span className="audit-tech-label">معرف الجهاز (Device ID):</span>
                    <span className="audit-tech-val">{device.deviceId || event.deviceId || '—'}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Reason or Note if present */}
            {event.reason && (
              <div className="audit-details-box audit-details-box--full">
                <div className="audit-details-box__header">
                  <h3>السبب أو التبرير الرقابي المسجل</h3>
                </div>
                <div className="audit-details-box__content">
                  <p className="audit-reason-text">{event.reason}</p>
                </div>
              </div>
            )}
          </div>
        </div>

        <footer className="audit-details-footer">
          <button type="button" className="audit-details-close-action" onClick={onClose}>
            إغلاق
          </button>
        </footer>
      </div>

      {/* Child Modals */}
      {showDiff && (
        <DiffViewerModal
          changes={event.changesSafe}
          title={`مقارنة تغييرات الحدث #${event.eventNo}`}
          onClose={() => setShowDiff(false)}
        />
      )}

      {showPrint && orderSnapshot && (
        <OrderInvoicePrint
          orderSnapshot={orderSnapshot}
          onClose={() => setShowPrint(false)}
        />
      )}
    </div>,
    document.body
  );
}
