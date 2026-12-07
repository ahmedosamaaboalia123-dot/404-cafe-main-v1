import React, { useState } from 'react';
import { ArrowDownCircle, ArrowUpCircle, Plus } from 'lucide-react';
import CashDenominationsPad from './CashDenominationsPad';
import { movementSchema } from '../schemas/drawer.schema';

const CASH_IN_CLASSES = [
  { value: 'MANUAL', label: 'تغذية نقدية للعهدة (MANUAL)' },
  { value: 'FLOAT_REFILL', label: 'تغذية عهدة من الخزينة المركزية (FLOAT_REFILL)' },
  { value: 'OTHER_INCOME', label: 'إيرادات متنوعة (OTHER_INCOME)' },
  { value: 'SUPPLIER_RECEIVABLE_COLLECTION', label: 'تحصيل مستحقات مورد (SUPPLIER)' }
];

const CASH_OUT_CLASSES = [
  { value: 'EXPENSE', label: 'فواتير ونثريات تشغيلية (EXPENSE)' },
  { value: 'SUPPLIES', label: 'خامات ومستلزمات طارئة (SUPPLIES)' },
  { value: 'MAINTENANCE', label: 'صيانة ونظافة وإصلاحات (MAINTENANCE)' },
  { value: 'UTILITIES', label: 'فواتير ومرافق (UTILITIES)' },
  { value: 'HOSPITALITY', label: 'بوفيه وضيافة (HOSPITALITY)' },
  { value: 'SAFE_DROP', label: 'توريد نقدية للخزينة المركزية (SAFE_DROP)' },
  { value: 'SUPPLIER_DEBT_PAYMENT', label: 'سداد ديون مورد (SUPPLIER)' },
  { value: 'MANUAL', label: 'تسوية نقدية يدوية (MANUAL)' }
];

const PAYMENT_METHODS = [
  { value: 'CASH', label: 'نقدًا (كاش الدرج)' },
  { value: 'CARD', label: 'بطاقة بنكية (فيزا / ماستر)' },
  { value: 'INSTAPAY', label: 'إنستاباي (InstaPay)' },
  { value: 'WALLET', label: 'محفظة إلكترونية' }
];

export default function DrawerMovementForms({
  shiftId,
  expectedVersion = 0,
  cashIn,
  cashOut,
  onMessage,
  cashInInputRef,
  cashOutInputRef
}) {
  const [income, setIncome] = useState({
    amount: '',
    description: '',
    reason: '',
    accountingClass: 'MANUAL',
    paymentMethod: 'CASH'
  });
  const [expense, setExpense] = useState({
    amount: '',
    description: '',
    reason: '',
    accountingClass: 'EXPENSE',
    paymentMethod: 'CASH'
  });

  const [formError, setFormError] = useState('');

  const submit = (mutation, values, reset, defaultValues, successMsg) => (event) => {
    event.preventDefault();
    setFormError('');

    const rawPayload = {
      amount: String(values.amount || '').trim(),
      description: (values.description || '').trim(),
      reason: (values.reason || '').trim() || undefined,
      accountingClass: values.accountingClass,
      paymentMethod: values.paymentMethod,
      expectedVersion: Number(expectedVersion) || 0
    };

    const parseResult = movementSchema.safeParse(rawPayload);
    if (!parseResult.success) {
      setFormError(parseResult.error.issues[0]?.message || 'بيانات غير صحيحة');
      return;
    }

    mutation.mutate(
      { shiftId, body: parseResult.data, data: parseResult.data },
      {
        onSuccess: () => {
          reset(defaultValues);
          if (typeof onMessage === 'function') {
            onMessage(successMsg);
          }
        },
        onError: (err) => {
          setFormError(err.message || 'حدث خطأ أثناء تسجيل الحركة');
        }
      }
    );
  };

  return (
    <section className="drawer-forms" style={{ borderRadius: 0 }}>
      {formError && (
        <div className="drawer-alert error" role="alert" style={{ gridColumn: '1 / -1', borderRadius: 0, marginBottom: '8px' }}>
          {formError}
        </div>
      )}

      {/* نموذج الإيداع / الوارد */}
      <form
        onSubmit={submit(
          cashIn,
          income,
          setIncome,
          { amount: '', description: '', reason: '', accountingClass: 'MANUAL', paymentMethod: 'CASH' },
          'تم تسجيل الوارد بنجاح'
        )}
        style={{ borderRadius: 0 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: '6px', margin: 0 }}>
            <ArrowUpCircle size={18} color="#247342" /> وارد يدوي
          </h3>
          <span style={{ fontSize: '10px', background: '#e5e7eb', padding: '1px 6px', borderRadius: 0 }}>
            F2
          </span>
        </div>

        <label htmlFor="cash-in-amount">
          <span>المبلغ</span>
          <input
            ref={cashInInputRef}
            required
            id="cash-in-amount"
            name="cashInAmount"
            inputMode="decimal"
            placeholder="مثال: 500.00"
            disabled={cashIn?.isPending}
            value={income.amount}
            onChange={(e) => setIncome({ ...income, amount: e.target.value })}
            style={{ borderRadius: 0, fontVariantNumeric: 'tabular-nums' }}
          />
        </label>

        {/* لوحة عد الفئات النقدية السريعة (DRW-U03) */}
        <CashDenominationsPad
          currentAmount={income.amount}
          disabled={cashIn?.isPending}
          onApply={(calculated) => setIncome({ ...income, amount: calculated })}
        />

        <label htmlFor="cash-in-class">
          <span>التصنيف المحاسبي المعياري</span>
          <select
            id="cash-in-class"
            name="cashInClass"
            disabled={cashIn?.isPending}
            value={income.accountingClass}
            onChange={(e) => setIncome({ ...income, accountingClass: e.target.value })}
            style={{ borderRadius: 0 }}
          >
            {CASH_IN_CLASSES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        <label htmlFor="cash-in-method">
          <span>طريقة الدفع</span>
          <select
            id="cash-in-method"
            name="cashInMethod"
            disabled={cashIn?.isPending}
            value={income.paymentMethod}
            onChange={(e) => setIncome({ ...income, paymentMethod: e.target.value })}
            style={{ borderRadius: 0 }}
          >
            {PAYMENT_METHODS.map((pm) => (
              <option key={pm.value} value={pm.value}>
                {pm.label}
              </option>
            ))}
          </select>
        </label>

        <label htmlFor="cash-in-reason">
          <span>السبب</span>
          <input
            id="cash-in-reason"
            name="cashInReason"
            disabled={cashIn?.isPending}
            value={income.reason}
            onChange={(e) => setIncome({ ...income, reason: e.target.value })}
            placeholder="سبب الإيداع..."
            style={{ borderRadius: 0 }}
          />
        </label>

        <label htmlFor="cash-in-description">
          <span>البيان</span>
          <input
            required
            id="cash-in-description"
            name="cashInDescription"
            disabled={cashIn?.isPending}
            value={income.description}
            onChange={(e) => setIncome({ ...income, description: e.target.value })}
            placeholder="تفاصيل الوارد..."
            style={{ borderRadius: 0 }}
          />
        </label>

        <button disabled={cashIn?.isPending} style={{ borderRadius: 0 }}>
          <Plus size={15} />
          {cashIn?.isPending ? 'جاري التسجيل...' : 'تسجيل الوارد'}
        </button>
      </form>

      {/* نموذج المصروف / الصادر */}
      <form
        onSubmit={submit(
          cashOut,
          expense,
          setExpense,
          { amount: '', description: '', reason: '', accountingClass: 'EXPENSE', paymentMethod: 'CASH' },
          'تم تسجيل المصروف بنجاح'
        )}
        style={{ borderRadius: 0 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: '6px', margin: 0 }}>
            <ArrowDownCircle size={18} color="#a72d31" /> صادر يدوي
          </h3>
          <span style={{ fontSize: '10px', background: '#e5e7eb', padding: '1px 6px', borderRadius: 0 }}>
            F3
          </span>
        </div>

        <label htmlFor="cash-out-amount">
          <span>المبلغ</span>
          <input
            ref={cashOutInputRef}
            required
            id="cash-out-amount"
            name="cashOutAmount"
            inputMode="decimal"
            placeholder="مثال: 150.00"
            disabled={cashOut?.isPending}
            value={expense.amount}
            onChange={(e) => setExpense({ ...expense, amount: e.target.value })}
            style={{ borderRadius: 0, fontVariantNumeric: 'tabular-nums' }}
          />
        </label>

        {/* لوحة عد الفئات النقدية السريعة (DRW-U03) */}
        <CashDenominationsPad
          currentAmount={expense.amount}
          disabled={cashOut?.isPending}
          onApply={(calculated) => setExpense({ ...expense, amount: calculated })}
        />

        <label htmlFor="cash-out-class">
          <span>التصنيف المحاسبي المعياري</span>
          <select
            id="cash-out-class"
            name="cashOutClass"
            disabled={cashOut?.isPending}
            value={expense.accountingClass}
            onChange={(e) => setExpense({ ...expense, accountingClass: e.target.value })}
            style={{ borderRadius: 0 }}
          >
            {CASH_OUT_CLASSES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        <label htmlFor="cash-out-method">
          <span>طريقة الصرف</span>
          <select
            id="cash-out-method"
            name="cashOutMethod"
            disabled={cashOut?.isPending}
            value={expense.paymentMethod}
            onChange={(e) => setExpense({ ...expense, paymentMethod: e.target.value })}
            style={{ borderRadius: 0 }}
          >
            {PAYMENT_METHODS.map((pm) => (
              <option key={pm.value} value={pm.value}>
                {pm.label}
              </option>
            ))}
          </select>
        </label>

        <label htmlFor="cash-out-reason">
          <span>السبب</span>
          <input
            id="cash-out-reason"
            name="cashOutReason"
            disabled={cashOut?.isPending}
            value={expense.reason}
            onChange={(e) => setExpense({ ...expense, reason: e.target.value })}
            placeholder="سبب الصرف أو اسم المستلم..."
            style={{ borderRadius: 0 }}
          />
        </label>

        <label htmlFor="cash-out-description">
          <span>البيان</span>
          <input
            required
            id="cash-out-description"
            name="cashOutDescription"
            disabled={cashOut?.isPending}
            value={expense.description}
            onChange={(e) => setExpense({ ...expense, description: e.target.value })}
            placeholder="تفاصيل الصرف..."
            style={{ borderRadius: 0 }}
          />
        </label>

        <button className="expense" disabled={cashOut?.isPending} style={{ borderRadius: 0 }}>
          <Plus size={15} />
          {cashOut?.isPending ? 'جاري التسجيل...' : 'تسجيل الصادر'}
        </button>
      </form>
    </section>
  );
}
