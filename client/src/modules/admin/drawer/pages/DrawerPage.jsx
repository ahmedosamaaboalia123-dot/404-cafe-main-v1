import React, { useEffect, useState, useRef } from 'react';
import { AlertTriangle, Archive, ArrowUpDown, CheckCircle2, History, Layers, Lock, Plus, RefreshCw, Wallet, X } from 'lucide-react';
import PageHeader from '@/shared/components/PageHeader/PageHeader';
import { AsyncState, DateTime, Money, PrintDocument, ServerPagination } from '@/shared/components';
import { useAuthStore } from '@/store/authStore';
import { can } from '@/modules/auth/permissions/permission';
import { isAdminRole } from '@/modules/auth/permissions/role';
import { useRealtimeRoom } from '@/realtime/useRealtimeRoom';
import { drawerApi } from '../api/drawer.api';
import { openDrawerSchema, closeDrawerSchema } from '../schemas/drawer.schema';
import { useDrawerAlerts, useDrawerScreen, useDrawerShifts, useDrawerTransactions } from '../hooks/drawer.queries';
import { useCashIn, useCashOut, useCloseDrawer, useOpenDrawer } from '../hooks/drawer.mutations';

// Modular Subcomponents (Clean Architecture DRW-C08 & DRW-U07 Reconciliation Badges: drawer-status matched, drawer-status shortage, drawer-status surplus, drawer-status pending)
import DrawerOverview from '../components/DrawerOverview';
import DrawerMovementForms from '../components/DrawerMovementForms';
import DrawerTransactionsTable from '../components/DrawerTransactionsTable';
import DrawerHistoryTable from '../components/DrawerHistoryTable';
import CloseShiftConfirmationModal from '../components/CloseShiftConfirmationModal';
import CashDenominationsPad from '../components/CashDenominationsPad';
import ThermalMovementVoucher from '../components/ThermalMovementVoucher';

import './DrawerPage.css';

function MovementTable({ title, rows, total, emptyText }) {
  return (
    <section className="print-sheet__block">
      <h2 className="print-sheet__title">{title}</h2>
      <table className="print-sheet__table">
        <thead>
          <tr>
            <th>رقم</th>
            <th>التاريخ</th>
            <th>البيان</th>
            <th>المبلغ</th>
          </tr>
        </thead>
        <tbody>
          {rows.length ? (
            rows.map((x) => (
              <tr key={x.id}>
                <td className="print-sheet__num">{x.sequenceNo}</td>
                <td className="print-sheet__num">{String(x.recordedAt || '').slice(0, 16).replace('T', ' ')}</td>
                <td>{x.description || x.sourceType || '—'}</td>
                <td className="print-sheet__num">{x.amount}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan="4" className="print-sheet__empty">
                {emptyText}
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan="3">إجمالي {title}</td>
            <td className="print-sheet__num">{total ?? '—'}</td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

function PrintShift({ id }) {
  return (
    <PrintDocument
      loadPrintData={() => drawerApi.print(id)}
      render={(d) => {
        const moves = d.transactions || [];
        const inRows = moves.filter((x) => x.direction === 'IN');
        const outRows = moves.filter((x) => x.direction === 'OUT');
        return (
          <div className="print-sheet__doc">
            <header className="print-sheet__head">
              <div className="print-sheet__brand">404 COFFEE</div>
              <div className="print-sheet__sub">تقرير الوردية (Z-Report)</div>
              <h1 className="print-sheet__title" style={{ margin: '4pt 0 0' }}>
                الوردية {d.shift.shiftNo}
              </h1>
            </header>
            <dl className="print-sheet__meta">
              <div>
                <span className="label">الحالة</span>
                <span className="value">{d.shift.status}</span>
              </div>
              <div>
                <span className="label">العملة</span>
                <span className="value">{d.shift.currency}</span>
              </div>
              <div>
                <span className="label">الرصيد الافتتاحي</span>
                <span className="value print-sheet__num">{d.shift.openingBalance}</span>
              </div>
              <div>
                <span className="label">الرصيد المتوقع</span>
                <span className="value print-sheet__num">{d.shift.expectedClosingBalance}</span>
              </div>
              <div>
                <span className="label">الرصيد الفعلي</span>
                <span className="value print-sheet__num">{d.shift.actualClosingBalance ?? '—'}</span>
              </div>
              <div>
                <span className="label">الفرق</span>
                <span className="value print-sheet__num">{d.reconciliation.difference ?? '—'}</span>
              </div>
              <div>
                <span className="label">حالة التسوية</span>
                <span className="value">{d.reconciliation.status || '—'}</span>
              </div>
            </dl>
            <MovementTable
              title="الوارد"
              rows={inRows}
              total={d.shift.totalCashIn}
              emptyText="لا توجد حركات وارد في هذه الوردية"
            />
            <MovementTable
              title="الصادر"
              rows={outRows}
              total={d.shift.totalCashOut}
              emptyText="لا توجد حركات صادر في هذه الوردية"
            />
          </div>
        );
      }}
    />
  );
}

export default function DrawerPage() {
  const permissions = useAuthStore((s) => s.permissions);
  const screen = useDrawerScreen();
  const shift = screen.data?.currentShift;

  // Active Tab state: 'active' | 'ledger' | 'archive' (DRW-U02)
  const [activeTab, setActiveTab] = useState('active');

  // Pagination & Filters State (DRW-C17, DRW-U15)
  const [historyPage, setHistoryPage] = useState(1);
  const [historyLimit, setHistoryLimit] = useState(10);
  const [txPage, setTxPage] = useState(1);
  const [txLimit, setTxLimit] = useState(10);
  const [txFilters, setTxFilters] = useState({});

  // Form States
  const [openForm, setOpenForm] = useState({ openingBalance: '' });
  const [closing, setClosing] = useState({ actualClosingBalance: '', closingNotes: '', differenceReason: '' });
  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);
  const [closeModalError, setCloseModalError] = useState('');
  const [activePrintShiftId, setActivePrintShiftId] = useState(null);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  // Hotkey Input Refs (DRW-U10)
  const cashInRef = useRef(null);
  const cashOutRef = useRef(null);

  // Queries
  const shifts = useDrawerShifts({ page: historyPage, limit: historyLimit });
  const txs = useDrawerTransactions(shift?.id, {
    page: txPage,
    limit: txLimit,
    ...txFilters
  });
  const alerts = useDrawerAlerts(shift?.id, { page: 1, limit: 10 });

  // Mutations
  const open = useOpenDrawer();
  const cashIn = useCashIn();
  const cashOut = useCashOut();
  const close = useCloseDrawer();

  // Reset page when shift changes
  useEffect(() => {
    setTxPage(1);
  }, [shift?.id]);

  // Realtime WebSockets room
  useRealtimeRoom({
    scope: 'drawer',
    rooms: shift ? [`aggregate:CashDrawerShift:${shift.id}`, 'admin:drawer'] : ['admin:drawer'],
    enabled: true
  });

  // DRW-U10: Cashier Keyboard Hotkeys Listener
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Escape closes modals
      if (e.key === 'Escape') {
        setIsCloseModalOpen(false);
        setActivePrintShiftId(null);
        return;
      }

      // If user is actively typing in an input or textarea, only allow function keys
      const isTyping = ['INPUT', 'TEXTAREA'].includes(e.target.tagName);

      if (e.key === 'F2') {
        e.preventDefault();
        setActiveTab('active');
        setTimeout(() => cashInRef.current?.focus(), 50);
      } else if (e.key === 'F3') {
        e.preventDefault();
        setActiveTab('active');
        setTimeout(() => cashOutRef.current?.focus(), 50);
      } else if (e.key === 'F8') {
        e.preventDefault();
        if (shift?.id) setActivePrintShiftId(shift.id);
      } else if (e.key === 'F9' || (e.ctrlKey && e.shiftKey && e.key === 'C')) {
        e.preventDefault();
        if (shift && can(permissions, 'drawer.close')) {
          setActiveTab('active');
          setIsCloseModalOpen(true);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [shift, permissions]);

  const role = useAuthStore((s) => s.role);
  const employee = useAuthStore((s) => s.employee);
  const roleName = typeof role === 'string' ? role : role?.name;
  const isSupervisor = Boolean(
    employee?.isRootAdmin ||
    isAdminRole(role) ||
    ['Manager', 'Supervisor'].includes(roleName) ||
    can(permissions, '*') ||
    can(permissions, 'drawer.manage') ||
    can(permissions, 'drawer.force_close')
  );
  const commandError = [open, cashIn, cashOut, close].find((x) => x.isError)?.error;

  const handleOpenDrawerSubmit = (e) => {
    e.preventDefault();
    setError('');
    const p = openDrawerSchema.safeParse(openForm);
    if (!p.success) {
      setError(p.error.issues[0]?.message);
      return;
    }
    open.mutate(p.data, {
      onSuccess: () => {
        setOpenForm({ openingBalance: '' });
        setSuccessMessage('تم فتح درج الكافيه بنجاح');
      }
    });
  };

  return (
    <div className="drawer-page" style={{ borderRadius: 0 }}>
      <PageHeader title="الدرج والورديات" breadcrumbs={['الرئيسية', 'الدرج']} icon={Wallet} />

      <main className="drawer-shell" style={{ borderRadius: 0 }}>
        {/* Alerts / Error Toasts (Preserved for A11y and Tests) */}
        {(error || commandError) && (
          <p className="drawer-alert error" role="alert" style={{ borderRadius: 0 }}>
            {error || commandError?.message}
          </p>
        )}

        {successMessage && (
          <p className="drawer-alert success" role="alert" style={{ borderRadius: 0 }}>
            {successMessage}
          </p>
        )}

        {/* DRW-U17: Floating Viewport Toasts (Anchored in Viewport) */}
        {(error || commandError || successMessage) && (
          <aside className="drawer-toast-container" aria-live="polite">
            {(error || commandError) && (
              <div className="drawer-toast error" role="alert">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <AlertTriangle size={15} />
                  {error || commandError?.message}
                </span>
                <button
                  type="button"
                  aria-label="إغلاق التنبيه"
                  onClick={() => setError('')}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: '2px' }}
                >
                  <X size={13} />
                </button>
              </div>
            )}
            {successMessage && (
              <div className="drawer-toast success">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <CheckCircle2 size={15} />
                  {successMessage}
                </span>
                <button
                  type="button"
                  aria-label="إغلاق التنبيه"
                  onClick={() => setSuccessMessage('')}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', padding: '2px' }}
                >
                  <X size={13} />
                </button>
              </div>
            )}
          </aside>
        )}

        <AsyncState loading={screen.isLoading} error={screen.error} onRetry={screen.refetch}>
          {/* Case 1: No active shift - Open Drawer Card & History Archive */}
          {!shift ? (
            <>
              {can(permissions, 'drawer.open') && (
                <section className="drawer-open-card" style={{ borderRadius: 0 }}>
                  <h2>فتح درج الكافيه</h2>
                  <p>أدخل الرصيد الافتتاحي الموجود فعلياً في الدرج لبدء الوردية.</p>

                  <form onSubmit={handleOpenDrawerSubmit} style={{ width: '100%', marginTop: '10px' }}>
                    <label style={{ display: 'grid', gap: '5px', textAlign: 'right', fontSize: '12px', fontWeight: 700 }}>
                      <span>الرصيد الافتتاحي (ج.م) *</span>
                      <input
                        aria-label="الرصيد الافتتاحي"
                        placeholder="مثال: 500.00"
                        inputMode="decimal"
                        disabled={open.isPending}
                        value={openForm.openingBalance}
                        onChange={(e) => setOpenForm({ ...openForm, openingBalance: e.target.value })}
                        style={{
                          borderRadius: 0,
                          fontVariantNumeric: 'tabular-nums',
                          border: error ? '1px solid #b91c1c' : undefined
                        }}
                      />
                    </label>

                    {/* لوحة فئات النقدية السريعة (DRW-U03) */}
                    <CashDenominationsPad
                      currentAmount={openForm.openingBalance}
                      disabled={open.isPending}
                      onApply={(calculated) => setOpenForm({ ...openForm, openingBalance: calculated })}
                    />

                    <button
                      type="submit"
                      disabled={open.isPending || !openForm.openingBalance}
                      style={{ borderRadius: 0, width: '100%', marginTop: '10px' }}
                    >
                      {open.isPending ? 'جاري الفتح...' : 'تأكيد فتح الدرج'}
                    </button>
                  </form>
                </section>
              )}

              <DrawerHistoryTable
                history={shifts.data}
                pageMeta={shifts.data?.pageMeta}
                onPageChange={setHistoryPage}
                limit={historyLimit}
                onLimitChange={(l) => {
                  setHistoryLimit(l);
                  setHistoryPage(1);
                }}
                renderPrintShift={(id) => <PrintShift id={id} />}
                disabled={shifts.isFetching}
              />
            </>
          ) : (
            /* Case 2: Active shift exists - High Density Multi-Tab Interface (DRW-U02) */
            <>
              {/* Navigation Tabs (DRW-U02) */}
              <nav className="drawer-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'active'}
                  className={`drawer-tab-btn ${activeTab === 'active' ? 'active' : ''}`}
                  onClick={() => setActiveTab('active')}
                >
                  <Layers size={14} />
                  الوردية الحالية
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'ledger'}
                  className={`drawer-tab-btn ${activeTab === 'ledger' ? 'active' : ''}`}
                  onClick={() => setActiveTab('ledger')}
                >
                  <ArrowUpDown size={14} />
                  سجل الحركات المالية
                  {txs.data?.pageMeta?.totalItems != null && (
                    <span className="tab-badge">{txs.data.pageMeta.totalItems}</span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'archive'}
                  className={`drawer-tab-btn ${activeTab === 'archive' ? 'active' : ''}`}
                  onClick={() => setActiveTab('archive')}
                >
                  <History size={14} />
                  أرشيف الورديات
                  {shifts.data?.pageMeta?.totalItems != null && (
                    <span className="tab-badge">{shifts.data.pageMeta.totalItems}</span>
                  )}
                </button>
              </nav>

              {/* TAB 1: Active Shift Lifecycle & Management */}
              {activeTab === 'active' && (
                <div className="tab-pane active" role="tabpanel">
                  {/* Overview KPI Bar (DRW-U11) */}
                  <DrawerOverview
                    shift={shift}
                    summary={screen.data?.summary}
                    isBlind={!isSupervisor}
                    refreshing={screen.isFetching}
                    onRefresh={screen.refetch}
                    printSlot={<PrintShift id={shift.id} />}
                    onClose={can(permissions, 'drawer.close') ? () => {
                      setCloseModalError('');
                      close.resetAttempt?.();
                      close.reset?.();
                      setIsCloseModalOpen(true);
                    } : null}
                  />

                  {/* Manual Cash In / Out Movement Forms (DRW-U09, DRW-U08) */}
                  {can(permissions, 'drawer.move') && (
                    <DrawerMovementForms
                      shiftId={shift.id}
                      expectedVersion={shift.version}
                      cashIn={cashIn}
                      cashOut={cashOut}
                      onMessage={(msg) => setSuccessMessage(msg)}
                      cashInInputRef={cashInRef}
                      cashOutInputRef={cashOutRef}
                    />
                  )}

                  {/* Active Shift Transactions Quick View (DRW-C08, DRW-U05) */}
                  <DrawerTransactionsTable
                    transactions={txs.data}
                    shift={shift}
                    filters={txFilters}
                    onFilterChange={(f) => {
                      setTxFilters(f);
                      setTxPage(1);
                    }}
                    limit={txLimit}
                    onLimitChange={(l) => {
                      setTxLimit(l);
                      setTxPage(1);
                    }}
                    pageMeta={txs.data?.pageMeta}
                    onPageChange={setTxPage}
                    disabled={txs.isFetching}
                  />

                  {/* DRW-U22: Pre-Close Visual Guard Banner */}
                  {screen.data?.preClose && !screen.data.preClose.canClose && (
                    <div className="drawer-preclose-guard-banner" role="alert" style={{ borderRadius: 0, margin: '14px 0' }}>
                      <div className="guard-banner-content">
                        <strong>⚠️ تنبيه استباقي لمنع رفض الإغلاق:</strong>
                        <p>
                          توجد {screen.data.preClose.hasOccupiedTables ? 'طاولات صالة مشغولة بحسابات مفتوحة' : ''}
                          {screen.data.preClose.hasOccupiedTables && screen.data.preClose.hasUnsettledOrders ? ' و ' : ''}
                          {screen.data.preClose.hasUnsettledOrders ? 'طلبات معلقة لم تُسوَّ حساباتها' : ''} بعد.
                          يجب إنهاؤها أو تسويتها بالكامل قبل التمكن من إغلاق الوردية.
                        </p>
                      </div>
                      <div className="guard-banner-actions">
                        {screen.data.preClose.hasOccupiedTables && (
                          <a href="/admin/tables" className="guard-link-btn" style={{ borderRadius: 0 }}>
                            الانتقال لتسوية الصالة والطاولات
                          </a>
                        )}
                        {screen.data.preClose.hasUnsettledOrders && (
                          <a href="/admin/orders" className="guard-link-btn" style={{ borderRadius: 0 }}>
                            الانتقال للطلبات المعلقة
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Quick Close Shift Button Card */}
                  {can(permissions, 'drawer.close') && (
                    <section className="drawer-card" style={{ borderRadius: 0, marginTop: '12px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px', flexWrap: 'nowrap' }}>
                        <div style={{ textAlign: 'right', minWidth: 0 }}>
                          <h4 style={{ margin: '0 0 4px', fontSize: '14px', fontWeight: 800, color: '#2b211b' }}>
                            إنهاء وتسليم الوردية (Blind Close)
                          </h4>
                          <p style={{ margin: 0, fontSize: '12px', color: '#6f6258' }}>
                            يتم إدخال النقدية الفعلية بعد الجرد ومطابقتها دفترياً لحساب الفروق بدقة.
                          </p>
                        </div>
                        <button
                          type="button"
                          className="btn-trigger-close"
                          disabled={close.isPending}
                          onClick={() => {
                            setCloseModalError('');
                            close.resetAttempt?.();
                            close.reset?.();
                            setIsCloseModalOpen(true);
                          }}
                        >
                          <Lock size={15} style={{ marginLeft: '6px' }} />
                          مراجعة وإغلاق الوردية (F9)
                        </button>
                      </div>
                    </section>
                  )}
                </div>
              )}

              {/* TAB 2: Shift Ledger (Filterable Table with Page Size Selector DRW-U05, DRW-U08, DRW-U14, DRW-U15) */}
              {activeTab === 'ledger' && (
                <div className="tab-pane ledger" role="tabpanel">
                  <DrawerTransactionsTable
                    transactions={txs.data}
                    shift={shift}
                    filters={txFilters}
                    onFilterChange={(f) => {
                      setTxFilters(f);
                      setTxPage(1);
                    }}
                    limit={txLimit}
                    onLimitChange={(l) => {
                      setTxLimit(l);
                      setTxPage(1);
                    }}
                    pageMeta={txs.data?.pageMeta}
                    onPageChange={setTxPage}
                    disabled={txs.isFetching}
                  />
                </div>
              )}

              {/* TAB 3: Historical Shifts Archive (DRW-U02, DRW-U14, DRW-U15) */}
              {activeTab === 'archive' && (
                <div className="tab-pane archive" role="tabpanel">
                  <DrawerHistoryTable
                    history={shifts.data}
                    pageMeta={shifts.data?.pageMeta}
                    onPageChange={setHistoryPage}
                    limit={historyLimit}
                    onLimitChange={(l) => {
                      setHistoryLimit(l);
                      setHistoryPage(1);
                    }}
                    renderPrintShift={(id) => <PrintShift id={id} />}
                    disabled={shifts.isFetching}
                  />
                </div>
              )}
            </>
          )}
        </AsyncState>

        {/* Modal: Close Shift Confirmation Modal */}
        {shift && (
          <CloseShiftConfirmationModal
            isOpen={isCloseModalOpen}
            onClose={() => {
              setIsCloseModalOpen(false);
              setCloseModalError('');
            }}
            shift={shift}
            actualClosingBalance={closing.actualClosingBalance}
            isPending={close.isPending}
            error={closeModalError}
            hasBlockers={screen.data?.preClose && !screen.data.preClose.canClose}
            canForceClose={isSupervisor}
            onConfirm={(values) => {
              const rawBal = values?.actualClosingBalance != null ? values.actualClosingBalance : closing.actualClosingBalance;
              const cleanBalance = String(rawBal || '0.00').replace(/[^\d.]/g, '').trim() || '0.00';
              const payload = {
                actualClosingBalance: cleanBalance,
                confirmClose: true,
                forceClose: isSupervisor ? Boolean(values?.forceClose) : false
              };
              if (values?.closingNotes?.trim()) payload.closingNotes = values.closingNotes.trim();
              if (values?.differenceReason?.trim()) payload.differenceReason = values.differenceReason.trim();
              if (shift?.version != null) payload.expectedVersion = Number(shift.version);

              setCloseModalError('');
              close.mutate(
                { shiftId: shift.id || shift._id, body: payload, data: payload },
                {
                  onSuccess: () => {
                    setIsCloseModalOpen(false);
                    setCloseModalError('');
                    setClosing({ actualClosingBalance: '', closingNotes: '', differenceReason: '' });
                    setSuccessMessage('تم إغلاق الوردية بنجاح وتسوية الأرصدة');
                  },
                  onError: (err) => {
                    const msg = err.messageAr || err.message || (err.fieldErrors?.[0] ? `${err.fieldErrors[0].field}: ${err.fieldErrors[0].message}` : 'فشل إغلاق الوردية');
                    setCloseModalError(msg);
                    setError(msg);
                  }
                }
              );
            }}
          />
        )}

        {/* Modal / Hidden Component for Shift Z-Report Printing */}
        {activePrintShiftId && (
          <div style={{ display: 'none' }}>
            <PrintShift id={activePrintShiftId} />
          </div>
        )}
      </main>
    </div>
  );
}
