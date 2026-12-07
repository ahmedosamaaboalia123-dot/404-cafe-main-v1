import React from 'react';
import { ShoppingBag, ShieldCheck } from 'lucide-react';
import './AuditTabsNav.css';

/**
 * AUD-F01 & AUD-U01: Sovereign Audit Tabs Navigation (ADR-42)
 * Industrial 0px sharp ERP tabs switching between:
 * 1. Orders & Sales Audit Log
 * 2. General Operational & Security Events Log
 */
export default function AuditTabsNav({ activeTab = 'events', onTabChange, counts = {} }) {
  return (
    <nav className="audit-tabs-nav" role="tablist" aria-label="أقسام سجل الرقابة والتدقيق">
      <button
        type="button"
        role="tab"
        id="tab-events"
        aria-selected={activeTab === 'events'}
        aria-controls="panel-events"
        className={`audit-tab-btn ${activeTab === 'events' ? 'audit-tab-btn--active' : ''}`}
        onClick={() => onTabChange('events')}
      >
        <ShieldCheck className="audit-tab-icon" size={18} aria-hidden="true" />
        <span className="audit-tab-title">سجل الأحداث العامة</span>
        {counts.events !== undefined && (
          <span className="audit-tab-count tabular-nums">{counts.events}</span>
        )}
      </button>

      <button
        type="button"
        role="tab"
        id="tab-orders"
        aria-selected={activeTab === 'orders'}
        aria-controls="panel-orders"
        className={`audit-tab-btn ${activeTab === 'orders' ? 'audit-tab-btn--active' : ''}`}
        onClick={() => onTabChange('orders')}
      >
        <ShoppingBag className="audit-tab-icon" size={18} aria-hidden="true" />
        <span className="audit-tab-title">سجل الطلبات والمبيعات</span>
        {counts.orders !== undefined && (
          <span className="audit-tab-count tabular-nums">{counts.orders}</span>
        )}
      </button>
    </nav>
  );
}
