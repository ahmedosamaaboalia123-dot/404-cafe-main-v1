import { useState, useMemo, useEffect } from "react";
import { Check, CreditCard, Banknote, Split, Users, Plus, Trash2, X, AlertCircle } from "lucide-react";
import { formatDecimal } from "@/shared/utils/decimal";

const money = (val) => `${formatDecimal(val || 0, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;

export default function TableCheckoutModal({ isOpen, onClose, onConfirm, totalDue, isPending }) {
  const dueNum = Number(totalDue) || 0;
  const [mode, setMode] = useState("CASH"); // CASH | CARD | EQUAL | CUSTOM
  const [equalCount, setEqualCount] = useState(2);
  const [equalMethods, setEqualMethods] = useState(["CASH", "CASH"]);
  const [customSplits, setCustomSplits] = useState([
    { method: "CASH", amount: "" },
    { method: "CARD", amount: "" }
  ]);
  const [error, setError] = useState("");

  // Re-initialize state when modal opens or totalDue changes
  useEffect(() => {
    if (isOpen) {
      setMode("CASH");
      setEqualCount(2);
      setEqualMethods(["CASH", "CASH"]);
      const half = (dueNum / 2).toFixed(2);
      setCustomSplits([
        { method: "CASH", amount: half },
        { method: "CARD", amount: (dueNum - Number(half)).toFixed(2) }
      ]);
      setError("");
    }
  }, [isOpen, dueNum]);

  // Adjust equalMethods array when equalCount changes
  const handleEqualCountChange = (count) => {
    const c = Math.max(2, Math.min(10, count));
    setEqualCount(c);
    setEqualMethods((prev) => {
      const next = [...prev];
      while (next.length < c) next.push("CASH");
      return next.slice(0, c);
    });
  };

  // Compute equal split items
  const equalSplits = useMemo(() => {
    if (equalCount <= 0 || dueNum <= 0) return [];
    const baseShare = Math.floor((dueNum / equalCount) * 100) / 100;
    const remainder = Math.round((dueNum - baseShare * equalCount) * 100) / 100;
    return Array.from({ length: equalCount }, (_, idx) => {
      // Add remainder pennies to the first share so the sum is exact
      const amount = idx === 0 ? (baseShare + remainder).toFixed(2) : baseShare.toFixed(2);
      return {
        id: idx,
        method: equalMethods[idx] || "CASH",
        amount
      };
    });
  }, [equalCount, dueNum, equalMethods]);

  // Computed total and remaining for custom mode
  const customTotal = useMemo(() => {
    return customSplits.reduce((acc, s) => acc + (Number(s.amount) || 0), 0);
  }, [customSplits]);

  const customDiff = useMemo(() => {
    return Math.round((dueNum - customTotal) * 100) / 100;
  }, [dueNum, customTotal]);

  const handleAddCustomSplit = () => {
    if (customSplits.length >= 10) return;
    const remaining = Math.max(0, customDiff).toFixed(2);
    setCustomSplits([...customSplits, { method: "CASH", amount: remaining }]);
  };

  const handleRemoveCustomSplit = (index) => {
    if (customSplits.length <= 2) return;
    setCustomSplits(customSplits.filter((_, i) => i !== index));
  };

  const handleCustomSplitChange = (index, field, value) => {
    setCustomSplits((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError("");

    if (dueNum <= 0) {
      onConfirm(null);
      return;
    }

    if (mode === "CASH") {
      onConfirm({ method: "CASH", amount: String(dueNum) });
    } else if (mode === "CARD") {
      onConfirm({ method: "CARD", amount: String(dueNum) });
    } else if (mode === "EQUAL") {
      onConfirm({
        method: "SPLIT",
        splits: equalSplits.map((s) => ({ method: s.method, amount: String(s.amount) }))
      });
    } else if (mode === "CUSTOM") {
      if (Math.abs(customDiff) > 0.05) {
        setError(`مجموع مبالغ التقسيم (${customTotal.toFixed(2)}) لا يساوي إجمالي الفاتورة (${dueNum.toFixed(2)})`);
        return;
      }
      onConfirm({
        method: "SPLIT",
        splits: customSplits.map((s) => ({ method: s.method, amount: String(Number(s.amount) || 0) }))
      });
    }
  };

  if (!isOpen) return null;

  return (
    <div className="table-modal-overlay" onClick={onClose}>
      <div className="table-modal table-modal--cockpit" onClick={(e) => e.stopPropagation()} dir="rtl">
        <div className="table-modal__header">
          <div className="table-modal__title-box">
            <h3>سداد الحساب وإغلاق الطاولة</h3>
            <span className="table-modal__subtitle">منصة المحاسبة المرنة وتقسيم الشيك (Split Cockpit)</span>
          </div>
          <button type="button" className="table-modal__close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="table-modal__body">
          <div className="table-modal__due-banner">
            <span>المبلغ الإجمالي المستحق:</span>
            <strong className="table-modal__due-val tabular-nums">{money(totalDue)}</strong>
          </div>

          {dueNum > 0 && (
            <>
              <label className="table-modal__label">نمط وتوزيع السداد:</label>
              <div className="table-modal__methods table-modal__methods--cockpit">
                <button
                  type="button"
                  className={`table-modal__method-btn ${mode === "CASH" ? "active" : ""}`}
                  onClick={() => setMode("CASH")}
                >
                  <Banknote size={16} />
                  <span>نقدي كامل</span>
                </button>
                <button
                  type="button"
                  className={`table-modal__method-btn ${mode === "CARD" ? "active" : ""}`}
                  onClick={() => setMode("CARD")}
                >
                  <CreditCard size={16} />
                  <span>فيزا كامل</span>
                </button>
                <button
                  type="button"
                  className={`table-modal__method-btn ${mode === "EQUAL" ? "active" : ""}`}
                  onClick={() => setMode("EQUAL")}
                >
                  <Users size={16} />
                  <span>تقسيم بالتساوي</span>
                </button>
                <button
                  type="button"
                  className={`table-modal__method-btn ${mode === "CUSTOM" ? "active" : ""}`}
                  onClick={() => setMode("CUSTOM")}
                >
                  <Split size={16} />
                  <span>تقسيم مرن / مخصص</span>
                </button>
              </div>

              {/* Mode: EQUAL SPLIT */}
              {mode === "EQUAL" && (
                <div className="split-cockpit-section">
                  <div className="split-cockpit__header">
                    <label>عدد الأفراد المشاركين في الشيك:</label>
                    <div className="split-cockpit__stepper">
                      {[2, 3, 4, 5, 6].map((num) => (
                        <button
                          key={num}
                          type="button"
                          className={`btn-step ${equalCount === num ? "active" : ""}`}
                          onClick={() => handleEqualCountChange(num)}
                        >
                          {num} أفراد
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="split-cockpit__grid">
                    {equalSplits.map((item, idx) => (
                      <div key={item.id} className="split-share-card">
                        <div className="split-share-card__head">
                          <span className="split-share-card__label">فرد {idx + 1}</span>
                          <span className="split-share-card__amount tabular-nums">{money(item.amount)}</span>
                        </div>
                        <div className="split-share-card__method">
                          <select
                            value={equalMethods[idx] || "CASH"}
                            onChange={(e) => {
                              const newMethods = [...equalMethods];
                              newMethods[idx] = e.target.value;
                              setEqualMethods(newMethods);
                            }}
                          >
                            <option value="CASH">نقدي (كاش)</option>
                            <option value="CARD">بطاقة بنكية (فيزا)</option>
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Mode: CUSTOM SPLIT */}
              {mode === "CUSTOM" && (
                <div className="split-cockpit-section">
                  <div className="split-cockpit__custom-list">
                    {customSplits.map((item, idx) => (
                      <div key={idx} className="split-custom-row">
                        <span className="split-custom-row__idx">حصة {idx + 1}</span>
                        <select
                          className="split-custom-row__select"
                          value={item.method}
                          onChange={(e) => handleCustomSplitChange(idx, "method", e.target.value)}
                        >
                          <option value="CASH">نقدي</option>
                          <option value="CARD">فيزا</option>
                        </select>
                        <div className="split-custom-row__input-wrap">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            max={dueNum}
                            placeholder="المبلغ"
                            value={item.amount}
                            onChange={(e) => handleCustomSplitChange(idx, "amount", e.target.value)}
                            required
                          />
                          <span className="currency-tag">ج.م</span>
                        </div>
                        {customSplits.length > 2 && (
                          <button
                            type="button"
                            className="btn-remove-split"
                            onClick={() => handleRemoveCustomSplit(idx)}
                            title="حذف الحصة"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="split-cockpit__actions">
                    <button
                      type="button"
                      className="btn-add-split"
                      onClick={handleAddCustomSplit}
                      disabled={customSplits.length >= 10}
                    >
                      <Plus size={14} />
                      <span>إضافة حصة سداد أخرى</span>
                    </button>
                  </div>

                  <div className={`split-cockpit__status-bar ${Math.abs(customDiff) <= 0.05 ? "status-ok" : "status-diff"}`}>
                    <div className="status-col">
                      <span>الموزع:</span>
                      <strong className="tabular-nums">{money(customTotal)}</strong>
                    </div>
                    <div className="status-col">
                      <span>الفارق:</span>
                      <strong className="tabular-nums">{money(customDiff)}</strong>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {error && (
            <p className="table-modal__error" role="alert">
              <AlertCircle size={14} />
              <span>{error}</span>
            </p>
          )}

          <div className="table-modal__actions">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={isPending}>
              إلغاء
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={isPending || (mode === "CUSTOM" && Math.abs(customDiff) > 0.05)}
            >
              <Check size={16} />
              {isPending ? "جاري التحصيل والإغلاق..." : "تأكيد السداد والطباعة"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
