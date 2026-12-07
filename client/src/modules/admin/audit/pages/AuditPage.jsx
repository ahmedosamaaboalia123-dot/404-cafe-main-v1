import React, { useEffect, useMemo, useState } from 'react';
import { History } from 'lucide-react';
import PageHeader from '@/shared/components/PageHeader/PageHeader';
import { ServerPagination } from '@/shared/components';
import { can } from '@/modules/auth/permissions/permission';
import { useAuthStore } from '@/store/authStore';
import { useAuditScreen } from '../hooks/useAuditQueries';
import { auditFilterSchema, firstAuditFormError } from '../schemas/audit.schema';
import AuditTabsNav from '../components/AuditTabsNav';
import AuditFilterBar from '../components/AuditFilterBar';
import OrdersAuditTab from '../components/OrdersAuditTab';
import EventsLogTable from '../components/EventsLogTable';
import OrderItemsModal from '../components/OrderItemsModal';
import OrderInvoicePrint from '../components/OrderInvoicePrint';
import DiffViewerModal from '../components/DiffViewerModal';
import AuditDetailsModal from '../components/AuditDetailsModal';
import AuditTableSkeleton from '../components/AuditTableSkeleton';
import AuditHeaderActions from '../components/AuditHeaderActions';
import { useAuditUrlFilters } from '../hooks/useAuditUrlFilters';
import { useAuditRealtime } from '../hooks/useAuditRealtime';
import { useAuditShortcuts } from '../hooks/useAuditShortcuts';
import { mapAuditList } from '../adapters/audit.mapper';
import { auditApi } from '../api/audit.api';
import '../components/EventsLogTheme.css';
import './AuditPage.css';

const emptyDraft = {
  search: '',
  module: '',
  eventType: '',
  actorId: '',
  result: '',
  severity: '',
  from: '',
  to: ''
};

const toIsoWithOffset = (localValue) => {
  if (!localValue) return undefined;
  const date = new Date(localValue);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};

export default function AuditPage() {
  const permissions = useAuthStore((state) => state.permissions);
  const canRead = can(permissions, 'audit.read');
  const canExport = can(permissions, 'audit.export');

  // AUD-F17 & AUD-S06: Live WebSocket listener for audit stream
  const { isConnected } = useAuditRealtime(canRead);

  // AUD-D13: Synchronize filters with URL search parameters
  const { filters: urlFilters, setFilters: setUrlFilters, clearFilters: clearUrlFilters } = useAuditUrlFilters();

  const [activeTab, setActiveTab] = useState(() => urlFilters.tab || 'events');

  // AUD-D13: Keep activeTab synchronized with browser navigation
  useEffect(() => {
    if (urlFilters.tab && urlFilters.tab !== activeTab) {
      setActiveTab(urlFilters.tab);
    }
  }, [urlFilters.tab]);

  const [draft, setDraft] = useState(() => ({ ...emptyDraft, ...urlFilters }));
  const [applied, setApplied] = useState(() => ({ ...urlFilters }));
  const [formError, setFormError] = useState('');
  const [page, setPage] = useState(urlFilters.page || 1);
  const [limit, setLimit] = useState(urlFilters.limit || 10);
  const [expandedId, setExpandedId] = useState(null);

  // AUD-F03, AUD-F04, AUD-F09, AUD-C06: Dedicated Portal Modals State
  const [selectedOrderSnapshot, setSelectedOrderSnapshot] = useState(null);
  const [selectedPrintSnapshot, setSelectedPrintSnapshot] = useState(null);
  const [selectedDiffEvent, setSelectedDiffEvent] = useState(null);
  const [selectedDetailsEvent, setSelectedDetailsEvent] = useState(null);
  const [isExporting, setIsExporting] = useState(false);

  // AUD-C09 & Contract: Full support for dynamic page limit (10, 25, 50, 100)
  const params = useMemo(
    () => ({
      ...applied,
      tab: activeTab,
      page,
      limit
    }),
    [applied, activeTab, page, limit]
  );

  const screen = useAuditScreen(params);

  // AUD-U13: Sovereign ERP Keyboard Shortcuts (/, r, Esc, 1, 2)
  const isAnyModalOpen = Boolean(
    selectedOrderSnapshot || selectedPrintSnapshot || selectedDiffEvent || selectedDetailsEvent
  );

  useAuditShortcuts({
    onRefresh: () => screen.refetch(),
    onCloseModal: () => {
      setSelectedOrderSnapshot(null);
      setSelectedPrintSnapshot(null);
      setSelectedDiffEvent(null);
      setSelectedDetailsEvent(null);
    },
    onSwitchTab: (tab) => handleTabChange(tab),
    isModalOpen: isAnyModalOpen,
    enabled: canRead
  });

  if (!canRead) {
    return (
      <div className="audit-page" dir="rtl">
        <PageHeader title="سجل الأحداث والرقابة" breadcrumbs={['الإدارة', 'سجل الأحداث']} icon={History} />
        <p className="audit-error" role="alert">ليس لديك صلاحية لعرض سجل الأحداث والرقابة.</p>
      </div>
    );
  }

  const summary = screen.data?.summary;
  const rawItems = screen.data?.items || [];
  // AUD-C16: Centralized mapper normalization
  const items = mapAuditList(rawItems);

  const hasActiveFilters = Boolean(
    applied.search ||
    applied.module ||
    applied.eventType ||
    applied.actorId ||
    applied.result ||
    applied.severity ||
    applied.from ||
    applied.to
  );

  const handleTabChange = (newTab) => {
    setActiveTab(newTab);
    setUrlFilters({ ...applied, tab: newTab, page: 1, limit });
    setPage(1);
    setExpandedId(null);
  };

  const applyFilters = (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    const parsed = auditFilterSchema.safeParse({
      ...(draft.search?.trim() ? { search: draft.search.trim() } : {}),
      ...(draft.module?.trim() ? { module: draft.module.trim() } : {}),
      ...(draft.eventType?.trim() ? { eventType: draft.eventType.trim() } : {}),
      ...(draft.actorId?.trim() ? { actorId: draft.actorId.trim() } : {}),
      ...(draft.result ? { result: draft.result } : {}),
      ...(draft.severity ? { severity: draft.severity } : {}),
      ...(draft.from ? { from: toIsoWithOffset(draft.from) } : {}),
      ...(draft.to ? { to: toIsoWithOffset(draft.to) } : {}),
      tab: activeTab
    });
    if (!parsed.success) {
      setFormError(firstAuditFormError(parsed));
      return;
    }
    setFormError('');
    setApplied(parsed.data);
    setUrlFilters({ ...parsed.data, tab: activeTab, page: 1, limit });
    setPage(1);
    setExpandedId(null);
  };

  const resetFilters = () => {
    setDraft(emptyDraft);
    setFormError('');
    setApplied({});
    clearUrlFilters();
    setUrlFilters({ tab: activeTab, page: 1, limit });
    setPage(1);
    setExpandedId(null);
  };

  // AUD-F15: Direct streaming CSV export with UTF-8 BOM
  const handleExportCsv = async () => {
    if (!canExport) {
      setFormError('ليس لديك صلاحية لتصدير سجل الأحداث');
      return;
    }
    try {
      setIsExporting(true);
      await auditApi.downloadCsv(params);
    } catch (err) {
      console.error('Failed to export CSV:', err);
      setFormError('تعذر تصدير السجل إلى ملف CSV. الرجاء المحاولة لاحقاً.');
    } finally {
      setIsExporting(false);
    }
  };

  const chips = [
    ['الإجمالي', summary?.total ?? 0],
    ['ناجح', summary?.success ?? 0],
    ['فاشل', summary?.failed ?? 0],
    ['مرفوض', summary?.denied ?? 0],
    ['تحذير', summary?.warning ?? 0],
    ['حرج', summary?.critical ?? 0]
  ];

  return (
    <div className="audit-page" dir="rtl">
      <PageHeader title="سجل الأحداث والرقابة التراكمية" breadcrumbs={['الإدارة', 'سجل الأحداث']} icon={History} />

      {/* AUD-F01 & AUD-U01: Sovereign 2-Tab Navigation Bar */}
      <AuditTabsNav
        activeTab={activeTab}
        onTabChange={handleTabChange}
        counts={{ [activeTab]: summary?.total }}
      />

      {/* AUD-U07 & AUD-F15: Single-Line Compact ERP Filter Bar with CSV Export */}
      <AuditFilterBar
        draft={draft}
        onChange={setDraft}
        onApply={applyFilters}
        onReset={resetFilters}
        onExportCsv={canExport ? handleExportCsv : undefined}
        activeTab={activeTab}
      />
      {formError && <p className="audit-error audit-filters__error" role="alert">{formError}</p>}
      {isExporting && <p className="audit-muted" style={{ margin: '4px 0' }}>جاري تجهيز وتنزيل ملف التصدير...</p>}

      {/* AUD-U03: Sharp 0px KPI Grid */}
      <div className="audit-chips" aria-label="ملخص إحصائيات سجل الأحداث">
        {chips.map(([label, value]) => (
          <article key={label} className="audit-chip">
            <span>{label}</span>
            <strong className="tabular-nums">{value}</strong>
          </article>
        ))}
      </div>

      <section className="audit-card" aria-label="أحداث التدقيق">
        <div className="audit-table-heading">
          <div>
            <h2>{activeTab === 'orders' ? 'سجل عمليات وطلبات المبيعات' : 'سجل الأحداث والعمليات الإدارية'}</h2>
            <p>من الأحدث إلى الأقدم · المنطقة الزمنية ثابتة بتوقيت القاهرة (Africa/Cairo)</p>
          </div>
          {/* AUD-U14: Top Header Actions with Live WebSocket Indicator */}
          <AuditHeaderActions
            isLive={isConnected}
            isRefreshing={screen.isFetching && !screen.isLoading}
            onRefresh={() => screen.refetch()}
            totalItems={screen.data?.pageMeta?.totalItems ?? items.length}
            activeTab={activeTab}
          />
        </div>

        {/* AUD-U18: Zero-CLS Skeleton during loading to prevent layout shift */}
        {screen.isLoading ? (
          <AuditTableSkeleton rowCount={limit} tab={activeTab} />
        ) : screen.isError ? (
          <div className="audit-error audit-page-error" role="alert">
            <p>{screen.error?.response?.data?.messageAr || screen.error?.message || 'تعذر تحميل سجل الرقابة.'}</p>
            <button type="button" onClick={() => screen.refetch()} className="audit-retry-btn">
              إعادة المحاولة
            </button>
          </div>
        ) : activeTab === 'orders' ? (
          <OrdersAuditTab
            items={items}
            onViewItems={setSelectedOrderSnapshot}
            onPrintReceipt={setSelectedPrintSnapshot}
            onViewDetails={setSelectedDetailsEvent}
            expandedId={expandedId}
            onToggleExpand={(id) => setExpandedId((curr) => (curr === id ? null : id))}
            hasActiveFilters={hasActiveFilters}
            onResetFilters={resetFilters}
          />
        ) : (
          <EventsLogTable
            items={items}
            expandedId={expandedId}
            onToggleExpand={(id) => setExpandedId((curr) => (curr === id ? null : id))}
            onViewItems={setSelectedOrderSnapshot}
            onViewDetailsModal={setSelectedDetailsEvent}
            onViewDiffModal={(event) => setSelectedDiffEvent(event)}
            hasActiveFilters={hasActiveFilters}
            onResetFilters={resetFilters}
          />
        )}

        {/* AUD-C09 & AUD-U16: Full Limit Range 10, 25, 50, 100 with Tabular Nums */}
        <ServerPagination
          meta={screen.data?.pageMeta}
          onPageChange={(next) => {
            setPage(next);
            setExpandedId(null);
            setUrlFilters({ ...applied, tab: activeTab, page: next, limit });
          }}
          onLimitChange={(newLimit) => {
            setLimit(newLimit);
            setPage(1);
            setExpandedId(null);
            setUrlFilters({ ...applied, tab: activeTab, page: 1, limit: newLimit });
          }}
          disabled={screen.isFetching}
          label={activeTab === 'orders' ? 'طلب' : 'حدث'}
        />
      </section>

      {/* AUD-F03: Order Items Portal Modal */}
      {selectedOrderSnapshot && (
        <OrderItemsModal
          orderSnapshot={selectedOrderSnapshot}
          onClose={() => setSelectedOrderSnapshot(null)}
        />
      )}

      {/* AUD-F04: 80mm Thermal Receipt Slip Preview & Print Modal */}
      {selectedPrintSnapshot && (
        <OrderInvoicePrint
          orderSnapshot={selectedPrintSnapshot}
          onClose={() => setSelectedPrintSnapshot(null)}
        />
      )}

      {/* AUD-F09: Side-by-Side Visual Diff Viewer Modal */}
      {selectedDiffEvent && (
        <DiffViewerModal
          changes={selectedDiffEvent.changesSafe}
          title={`مقارنة تغييرات الحدث #${selectedDiffEvent.eventNo || ''}`}
          onClose={() => setSelectedDiffEvent(null)}
        />
      )}

      {/* AUD-C06: Dedicated Audit Details Portal Modal */}
      {selectedDetailsEvent && (
        <AuditDetailsModal
          event={selectedDetailsEvent}
          onClose={() => setSelectedDetailsEvent(null)}
        />
      )}
    </div>
  );
}
