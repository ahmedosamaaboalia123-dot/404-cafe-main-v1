import React, { useState, useMemo } from 'react';
import { Calculator, Check, RotateCcw } from 'lucide-react';

const DENOMINATIONS = [
  { value: 200, label: '200 ج.م' },
  { value: 100, label: '100 ج.م' },
  { value: 50, label: '50 ج.م' },
  { value: 20, label: '20 ج.م' },
  { value: 10, label: '10 ج.م' },
  { value: 5, label: '5 ج.م' }
];

export default function CashDenominationsPad({ onApply, currentAmount = '' }) {
  const [isOpen, setIsOpen] = useState(false);
  const [counts, setCounts] = useState({
    200: '',
    100: '',
    50: '',
    20: '',
    10: '',
    5: '',
    coins: ''
  });

  const totalCents = useMemo(() => {
    let sum = 0;
    for (const d of DENOMINATIONS) {
      const count = parseInt(counts[d.value] || '0', 10);
      if (!isNaN(count) && count > 0) {
        sum += count * d.value * 100;
      }
    }
    const coins = parseFloat(counts.coins || '0');
    if (!isNaN(coins) && coins > 0) {
      sum += Math.round(coins * 100);
    }
    return sum;
  }, [counts]);

  const totalFormatted = (totalCents / 100).toFixed(2);

  const handleQuickAdd = (denomValue) => {
    const cur = parseInt(counts[denomValue] || '0', 10);
    setCounts((prev) => ({
      ...prev,
      [denomValue]: String(cur + 1)
    }));
  };

  const handleCountChange = (denomValue, val) => {
    const sanitized = val.replace(/\D/g, '');
    setCounts((prev) => ({
      ...prev,
      [denomValue]: sanitized
    }));
  };

  const handleCoinsChange = (val) => {
    // allow decimal like 2.50
    const sanitized = val.replace(/[^\d.]/g, '');
    setCounts((prev) => ({
      ...prev,
      coins: sanitized
    }));
  };

  const handleReset = () => {
    setCounts({
      200: '',
      100: '',
      50: '',
      20: '',
      10: '',
      5: '',
      coins: ''
    });
  };

  const handleApply = () => {
    if (onApply && totalCents > 0) {
      onApply(totalFormatted);
      setIsOpen(false);
    }
  };

  return (
    <div className="cash-denom-pad" style={{ borderRadius: 0, margin: '8px 0', width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="denom-toggle-btn"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '6px 12px',
            fontSize: '12px',
            fontWeight: 700,
            background: isOpen ? '#361f14' : '#4b2f22',
            color: '#ffffff',
            border: 'none',
            borderRadius: 0,
            cursor: 'pointer'
          }}
        >
          <Calculator size={14} />
          {isOpen ? 'إخفاء حاسبة فئات النقدية' : 'لوحة عد فئات النقدية (EGP)'}
        </button>

        {isOpen && totalCents > 0 && (
          <span style={{ fontSize: '13px', fontWeight: 800, color: '#247342', fontVariantNumeric: 'tabular-nums' }}>
            المجموع المحسوب: {totalFormatted} ج.م
          </span>
        )}
      </div>

      {isOpen && (
        <div
          className="denom-body"
          style={{
            marginTop: '8px',
            padding: '12px',
            background: '#faf7f5',
            border: '1px solid #dfd2c5',
            borderRadius: 0
          }}
        >
          {/* شريط الإضافة السريعة */}
          <div style={{ marginBottom: '10px' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, color: '#806e62', display: 'block', marginBottom: '4px' }}>
              إضافة سريعة بالورقة (+1):
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {DENOMINATIONS.map((d) => (
                <button
                  key={d.value}
                  type="button"
                  onClick={() => handleQuickAdd(d.value)}
                  style={{
                    padding: '4px 10px',
                    fontSize: '11px',
                    fontWeight: 700,
                    background: '#ffffff',
                    border: '1px solid #c7b9ab',
                    color: '#30251f',
                    borderRadius: 0,
                    cursor: 'pointer'
                  }}
                >
                  +{d.label}
                </button>
              ))}
            </div>
          </div>

          {/* شبكة عداد الورقات */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))',
              gap: '8px',
              marginBottom: '10px'
            }}
          >
            {DENOMINATIONS.map((d) => {
              const count = parseInt(counts[d.value] || '0', 10);
              const subtotal = (count * d.value).toFixed(2);
              return (
                <div
                  key={d.value}
                  style={{
                    background: '#ffffff',
                    padding: '6px 8px',
                    border: '1px solid #EDE3DA',
                    borderRadius: 0
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', fontWeight: 700, marginBottom: '2px' }}>
                    <span>{d.label}</span>
                    <span style={{ color: '#806e62', fontVariantNumeric: 'tabular-nums' }}>={subtotal}</span>
                  </div>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="عدد الورقات"
                    value={counts[d.value]}
                    onChange={(e) => handleCountChange(d.value, e.target.value)}
                    style={{
                      width: '100%',
                      padding: '4px 6px',
                      fontSize: '12px',
                      border: '1px solid #dfd2c5',
                      borderRadius: 0,
                      textAlign: 'center',
                      fontVariantNumeric: 'tabular-nums'
                    }}
                  />
                </div>
              );
            })}

            {/* حقل الفكة / القروش */}
            <div
              style={{
                background: '#ffffff',
                padding: '6px 8px',
                border: '1px solid #EDE3DA',
                borderRadius: 0
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', fontWeight: 700, marginBottom: '2px' }}>
                <span>فكة / عملات</span>
                <span style={{ color: '#806e62', fontVariantNumeric: 'tabular-nums' }}>={(parseFloat(counts.coins || '0') || 0).toFixed(2)}</span>
              </div>
              <input
                type="text"
                inputMode="decimal"
                placeholder="قيمة الفكة ج.م"
                value={counts.coins}
                onChange={(e) => handleCoinsChange(e.target.value)}
                style={{
                  width: '100%',
                  padding: '4px 6px',
                  fontSize: '12px',
                  border: '1px solid #dfd2c5',
                  borderRadius: 0,
                  textAlign: 'center',
                  fontVariantNumeric: 'tabular-nums'
                }}
              />
            </div>
          </div>

          {/* شريط الإجمالي والأزرار */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid #dfd2c5', paddingTop: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '12px', fontWeight: 700, color: '#30251f' }}>إجمالي العد:</span>
              <strong style={{ fontSize: '14px', color: '#247342', fontVariantNumeric: 'tabular-nums' }}>
                {totalFormatted} ج.م
              </strong>
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                type="button"
                onClick={handleReset}
                title="تصفير العداد"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 8px',
                  fontSize: '11px',
                  background: '#f3f4f6',
                  color: '#4b5563',
                  border: '1px solid #d1d5db',
                  borderRadius: 0,
                  cursor: 'pointer'
                }}
              >
                <RotateCcw size={12} />
                تصفير
              </button>
              <button
                type="button"
                onClick={handleApply}
                disabled={totalCents <= 0}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 12px',
                  fontSize: '12px',
                  fontWeight: 700,
                  background: totalCents > 0 ? '#247342' : '#9ca3af',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: 0,
                  cursor: totalCents > 0 ? 'pointer' : 'not-allowed'
                }}
              >
                <Check size={14} />
                تطبيق المبلغ في الحقل
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
