import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import { money } from './drawerUtils';
import CashDenominationsPad from './CashDenominationsPad';
import { closeDrawerSchema } from '../schemas/drawer.schema';
import { calculateDisplayedDifference } from '../adapters/drawer.adapter';

/**
 * CloseDrawerForm - ADR-08 Sharp Industrial Close Drawer Form with CashDenominationsPad (DRW-C08, DRW-U03)
 */
export default function CloseDrawerForm({
  shiftId,
  expectedBalance,
  expectedVersion = 0,
  isBlind = false,
  mutation,
  onCancel,
  onMessage,
  onTriggerModal
}) {
  const [actualBalance, setActualBalance] = useState('');
  const [notes, setNotes] = useState('');
  const [diffReason, setDiffReason] = useState('');
  const [formError, setFormError] = useState('');

  const showDifference = !isBlind && expectedBalance != null;
  const difference =
    actualBalance === '' || !showDifference
      ? null
      : calculateDisplayedDifference(actualBalance, expectedBalance);

  const handleSubmit = (event) => {
    event.preventDefault();
    setFormError('');

    const payload = {
      actualClosingBalance: String(actualBalance).trim(),
      closingNotes: notes.trim() || undefined,
      differenceReason: diffReason.trim() || undefined,
      expectedVersion: Number(expectedVersion) || 0,
      confirmClose: true
    };

    const parseResult = closeDrawerSchema.safeParse(payload);
    if (!parseResult.success) {
      setFormError(parseResult.error.issues[0]?.message || 'بيانات الإغلاق غير صحيحة');
      return;
    }

    if (onTriggerModal) {
      onTriggerModal(payload);
      return;
    }

    mutation.mutate(
      { shiftId, body: payload, data: payload },
      {
        onSuccess: () => {
          if (typeof onMessage === 'function') {
            onMessage('تم إغلاق الدرج وحفظ فرق التسوية بنجاح');
          }
        },
        onError: (err) => {
          setFormError(err.message || 'فشل إغلاق الوردية');
        }
      }
    );
  };

  return (
    <section className="drawer-open-card" style={{ borderRadius: 0, maxWidth: '520px', margin: '16px auto' }}>
      <Lock size={28} color="#a72d31" />
      <h2>إغلاق الدرج (Shift Close)</h2>
      <p style={{ color: '#6b7280', fontSize: '12px' }}>
        قم بعد النقدية الفيزيائية داخل الدرج وأدخل المبلغ الإجمالي بعد الجرد.
      </p>

      {formError && (
        <div className="drawer-alert error" role="alert" style={{ width: '100%', borderRadius: 0, marginTop: '8px' }}>
          {formError}
        </div>
      )}

      <form onSubmit={handleSubmit} style={{ width: '100%', marginTop: '12px' }}>
        <label style={{ display: 'grid', gap: '4px', textAlign: 'right', fontSize: '12px', fontWeight: 700 }}>
          <span>المبلغ الفعلي بعد الجرد (ج.م) *</span>
          <input
            required
            id="close-actual-balance"
            inputMode="decimal"
            placeholder="أدخل المبلغ بعد العد الفيزيائي"
            disabled={mutation?.isPending}
            value={actualBalance}
            onChange={(e) => setActualBalance(e.target.value)}
            style={{ borderRadius: 0, fontVariantNumeric: 'tabular-nums', padding: '8px 10px', fontSize: '13px' }}
          />
        </label>

        {/* لوحة فئات النقدية السريعة المصرية (DRW-U03) */}
        <CashDenominationsPad
          currentAmount={actualBalance}
          disabled={mutation?.isPending}
          onApply={(calculated) => setActualBalance(calculated)}
        />

        {showDifference && difference !== null && (
          <div
            style={{
              padding: '8px 12px',
              fontSize: '12px',
              fontWeight: 700,
              borderRadius: 0,
              background: Number(difference) === 0 ? '#e7f6ec' : Number(difference) < 0 ? '#fdecec' : '#fef3c7',
              color: Number(difference) === 0 ? '#247342' : Number(difference) < 0 ? '#a72d31' : '#b45309',
              border: '1px solid currentColor'
            }}
          >
            الفرق الاسترشادي للمشرف:{' '}
            <bdi className="bidi-money" dir="ltr" style={{ unicodeBidi: 'isolate', direction: 'ltr' }}>
              {Number(difference) > 0 ? `+${difference}` : difference} ج.م
            </bdi>{' '}
            ({Number(difference) === 0 ? 'مطابق' : Number(difference) < 0 ? 'عجز' : 'زيادة'})
          </div>
        )}

        <label style={{ display: 'grid', gap: '4px', textAlign: 'right', fontSize: '12px', fontWeight: 700 }}>
          <span>ملاحظات الإغلاق</span>
          <input
            id="close-notes"
            placeholder="اختياري (ملاحظات تشغيلية عند تسليم الوردية)"
            disabled={mutation?.isPending}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            style={{ borderRadius: 0, padding: '8px 10px', fontSize: '12px' }}
          />
        </label>

        <label style={{ display: 'grid', gap: '4px', textAlign: 'right', fontSize: '12px', fontWeight: 700 }}>
          <span>سبب الفرق (إن وجد)</span>
          <input
            id="close-diff-reason"
            placeholder="يُطلب توضيحه عند وجود عجز أو زيادة في التسوية"
            disabled={mutation?.isPending}
            value={diffReason}
            onChange={(e) => setDiffReason(e.target.value)}
            style={{ borderRadius: 0, padding: '8px 10px', fontSize: '12px' }}
          />
        </label>

        <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              disabled={mutation?.isPending}
              style={{
                flex: 1,
                background: '#f3f4f6',
                color: '#374151',
                border: '1px solid #d1d5db',
                borderRadius: 0,
                cursor: mutation?.isPending ? 'not-allowed' : 'pointer'
              }}
            >
              إلغاء
            </button>
          )}
          <button
            type="submit"
            className="close"
            disabled={!actualBalance || mutation?.isPending}
            style={{
              flex: 2,
              background: '#a72d31',
              color: '#ffffff',
              borderRadius: 0,
              fontWeight: 700,
              cursor: actualBalance ? 'pointer' : 'not-allowed'
            }}
          >
            <Lock size={15} />
            {mutation?.isPending ? 'جاري الإغلاق...' : 'مراجعة وتأكيد إغلاق الوردية'}
          </button>
        </div>
      </form>
    </section>
  );
}
