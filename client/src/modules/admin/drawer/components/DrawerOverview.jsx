import React, { useState, useEffect } from 'react';
import { CreditCard, DollarSign, Clock, Lock, Printer, RefreshCw, Smartphone, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { formatDrawerDate, money } from './drawerUtils';
import { useDrawerKPIs } from '../hooks/drawer.queries';
import LiveShiftTimer from './LiveShiftTimer';

/**
 * DrawerOverview - High-Density Industrial Shift Overview & Financial KPI Bar (ADR-08, ADR-10, DRW-U11, DRW-U18)
 */
export default function DrawerOverview({
  shift,
  summary: externalSummary,
  isBlind = false,
  refreshing = false,
  onRefresh,
  onClose,
  onPrint,
  printSlot
}) {
  const kpisQuery = useDrawerKPIs(shift?.id);
  const kpis = kpisQuery.data || {};

  const [elapsed, setElapsed] = useState('');

  // Live timer calculating elapsed duration (DRW-U18)
  useEffect(() => {
    if (!shift?.openedAt) return;
    const calculate = () => {
      const start = new Date(shift.openedAt).getTime();
      const end = shift.closedAt ? new Date(shift.closedAt).getTime() : Date.now();
      const diffSec = Math.max(0, Math.floor((end - start) / 1000));
      const hours = Math.floor(diffSec / 3600);
      const minutes = Math.floor((diffSec % 3600) / 60);
      const seconds = diffSec % 60;
      setElapsed(`${hours} س و ${minutes} د و ${seconds} ث`);
    };
    calculate();
    if (shift.closedAt) return;
    const interval = setInterval(calculate, 1000);
    return () => clearInterval(interval);
  }, [shift?.openedAt, shift?.closedAt]);

  const showBalance = !isBlind && shift?.expectedClosingBalance != null;
  const byPaymentMethod =
    externalSummary?.byPaymentMethod || shift?.summary?.byPaymentMethod || shift?.byPaymentMethod || null;

  const cashSales = kpis.cashSales != null ? kpis.cashSales : '—';
  const supplierPayments = kpis.supplierPayments != null ? kpis.supplierPayments : '—';
  const pettyCashExpenses = kpis.pettyCashExpenses != null ? kpis.pettyCashExpenses : '—';

  return (
    <div className="drawer-overview-container" style={{ borderRadius: 0, marginBottom: '12px' }}>
      {/* Header bar */}
      <section className="drawer-head" style={{ borderRadius: 0 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span className="drawer-live" style={{ borderRadius: 0 }}>درج مفتوح (نشط)</span>
            <LiveShiftTimer openedAt={shift?.openedAt} closedAt={shift?.closedAt} />
          </div>
          <h2 style={{ margin: '4px 0', fontVariantNumeric: 'tabular-nums' }}>
            وردية #{shift?.shiftNo || shift?.id || '—'}
          </h2>
          <p style={{ margin: 0, fontSize: '11px', color: '#806e62' }}>
            الموظف المسؤول:{' '}
            <strong>
              {shift?.openedByUser?.name || shift?.openedBy?.name || shift?.openedBy || '—'}
            </strong>{' '}
            — بدء الوردية: {formatDrawerDate(shift?.openedAt)}
          </p>
        </div>
        <div className="drawer-head-actions" style={{ display: 'flex', gap: '6px' }}>
          {printSlot ? (
            printSlot
          ) : onPrint ? (
            <button type="button" onClick={onPrint} style={{ borderRadius: 0, background: '#4b2f22' }} title="طباعة ملخص الوردية">
              <Printer size={14} />
              طباعة
            </button>
          ) : null}
          <button type="button" onClick={onRefresh} disabled={refreshing} style={{ borderRadius: 0 }}>
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
            تحديث
          </button>
          {onClose && (
            <button type="button" className="close" onClick={onClose} style={{ borderRadius: 0, background: '#a72d31' }}>
              <Lock size={14} />
              إغلاق الوردية
            </button>
          )}
        </div>
      </section>

      {/* DRW-U11: Comprehensive Real-Time Financial KPI Bar */}
      <section
        className="drawer-metrics-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '8px',
          marginTop: '10px'
        }}
      >
        {/* 1. Opening Float */}
        <article className="drawer-kpi-card" style={{ background: '#fff', border: '1px solid #EDE3DA', padding: '10px 12px', borderRadius: 0 }}>
          <span style={{ display: 'block', fontSize: '11px', color: '#806e62', fontWeight: 700 }}>الرصيد الافتتاحي</span>
          <strong style={{ fontSize: '15px', color: '#30251f', fontVariantNumeric: 'tabular-nums' }}>
            {money.format(Number(shift?.openingBalance || 0))}
          </strong>
        </article>

        {/* 2. Cash Orders In */}
        <article className="drawer-kpi-card" style={{ background: '#fff', border: '1px solid #EDE3DA', borderRight: '3px solid #247342', padding: '10px 12px', borderRadius: 0 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: '#247342', fontWeight: 700 }}>
            <TrendingUp size={12} />
            مبيعات كاش
          </span>
          <strong style={{ fontSize: '15px', color: '#247342', fontVariantNumeric: 'tabular-nums' }}>
            {cashSales !== '—' ? money.format(Number(cashSales)) : money.format(Number(shift?.totalCashIn || 0))}
          </strong>
        </article>

        {/* 3. Supplier Payouts Out */}
        <article className="drawer-kpi-card" style={{ background: '#fff', border: '1px solid #EDE3DA', borderRight: '3px solid #a72d31', padding: '10px 12px', borderRadius: 0 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: '#a72d31', fontWeight: 700 }}>
            <TrendingDown size={12} />
            سداد موردين
          </span>
          <strong style={{ fontSize: '15px', color: '#a72d31', fontVariantNumeric: 'tabular-nums' }}>
            {supplierPayments !== '—' ? money.format(Number(supplierPayments)) : '0.00 ج.م'}
          </strong>
        </article>

        {/* 4. Petty Cash Expenses */}
        <article className="drawer-kpi-card" style={{ background: '#fff', border: '1px solid #EDE3DA', borderRight: '3px solid #d97706', padding: '10px 12px', borderRadius: 0 }}>
          <span style={{ display: 'block', fontSize: '11px', color: '#d97706', fontWeight: 700 }}>مصروفات ونثريات</span>
          <strong style={{ fontSize: '15px', color: '#d97706', fontVariantNumeric: 'tabular-nums' }}>
            {pettyCashExpenses !== '—' ? money.format(Number(pettyCashExpenses)) : money.format(Number(shift?.totalCashOut || 0))}
          </strong>
        </article>

        {/* 5. Expected / Blind Physical Balance */}
        {showBalance ? (
          <article className="drawer-kpi-card" style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRight: '3px solid #0284c7', padding: '10px 12px', borderRadius: 0 }}>
            <span style={{ display: 'block', fontSize: '11px', color: '#0284c7', fontWeight: 700 }}>الرصيد النقدي بالدرج</span>
            <strong style={{ fontSize: '15px', color: '#0284c7', fontVariantNumeric: 'tabular-nums' }}>
              {money.format(Number(shift?.expectedClosingBalance || 0))}
            </strong>
          </article>
        ) : (
          <article className="drawer-kpi-card" style={{ background: '#f8fafc', border: '1px solid #cbd5e1', padding: '10px 12px', borderRadius: 0 }}>
            <span style={{ display: 'block', fontSize: '11px', color: '#64748b', fontWeight: 700 }}>الرصيد النقدي بالدرج</span>
            <strong style={{ fontSize: '12px', color: '#94a3b8' }}>سري (تدقيق المشرف)</strong>
          </article>
        )}
      </section>

      {/* تفصيل قنوات الدفع المتعددة (DRW-05 & DRW-U08) */}
      {byPaymentMethod && (
        <section
          className="drawer-payment-methods-bar"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
            gap: '8px',
            marginTop: '8px',
            borderRadius: 0
          }}
        >
          <div style={{ padding: '6px 10px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', color: '#64748b' }}>
              <DollarSign size={13} /> كاش نقدي
            </div>
            <strong style={{ fontVariantNumeric: 'tabular-nums', fontSize: '13px', color: '#0f172a' }}>
              {money.format(Number(byPaymentMethod.CASH || byPaymentMethod.cash || 0))}
            </strong>
          </div>

          <div style={{ padding: '6px 10px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', color: '#64748b' }}>
              <CreditCard size={13} /> بطاقة فيزا/ماستر
            </div>
            <strong style={{ fontVariantNumeric: 'tabular-nums', fontSize: '13px', color: '#0f172a' }}>
              {money.format(Number(byPaymentMethod.CARD || byPaymentMethod.card || 0))}
            </strong>
          </div>

          <div style={{ padding: '6px 10px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', color: '#64748b' }}>
              <Smartphone size={13} /> إنستاباي InstaPay
            </div>
            <strong style={{ fontVariantNumeric: 'tabular-nums', fontSize: '13px', color: '#0f172a' }}>
              {money.format(Number(byPaymentMethod.INSTAPAY || byPaymentMethod.instapay || 0))}
            </strong>
          </div>

          <div style={{ padding: '6px 10px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', color: '#64748b' }}>
              <Wallet size={13} /> محافظ إلكترونية
            </div>
            <strong style={{ fontVariantNumeric: 'tabular-nums', fontSize: '13px', color: '#0f172a' }}>
              {money.format(Number(byPaymentMethod.WALLET || byPaymentMethod.wallet || 0))}
            </strong>
          </div>
        </section>
      )}
    </div>
  );
}
