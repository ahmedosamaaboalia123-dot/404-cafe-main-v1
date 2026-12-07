import React from 'react';
import { RefreshCw, Radio } from 'lucide-react';
import './AuditHeaderActions.css';

/**
 * AUD-U14: Top Header Actions Bar with Live Realtime Indicator
 * Provides instant tactile feedback for WebSocket connectivity, manual refresh, and counters.
 */
export default function AuditHeaderActions({
  isLive = true,
  isRefreshing = false,
  onRefresh,
  totalItems = 0,
  activeTab = 'events'
}) {
  return (
    <div className="audit-header-actions" dir="rtl" aria-label="شريط إجراءات وحالة سجل الرقابة">
      {/* 1. Live Realtime Connection Indicator */}
      <div
        className={`audit-live-indicator ${isLive ? 'audit-live-indicator--online' : 'audit-live-indicator--offline'}`}
        title={isLive ? 'متصل بقناة البث الحي (WebSocket Active)' : 'غير متصل بالبث الحي (Offline)'}
      >
        <span className="audit-live-dot" aria-hidden="true" />
        <span className="audit-live-text">{isLive ? 'مباشر (Live)' : 'غير متصل (Offline)'}</span>
      </div>

      {/* 2. Manual Refresh Button */}
      {onRefresh && (
        <button
          type="button"
          className="audit-refresh-btn"
          onClick={onRefresh}
          disabled={isRefreshing}
          aria-label="تحديث سجل الأحداث فورياً"
          title="تحديث البيانات لحظياً (r)"
        >
          <RefreshCw
            size={13}
            className={`audit-refresh-icon ${isRefreshing ? 'audit-refresh-icon--spin' : ''}`}
            aria-hidden="true"
          />
          <span>{isRefreshing ? 'جاري التحديث...' : 'تحديث السجل'}</span>
        </button>
      )}

      {/* 3. Total Items Badge */}
      <div className="audit-header-counter tabular-nums">
        <span className="audit-counter-num">{totalItems}</span>
        <span className="audit-counter-label">{activeTab === 'orders' ? 'طلب' : 'حدث'}</span>
      </div>
    </div>
  );
}
