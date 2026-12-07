import React, { useState } from "react";
import { Plus, X, Layers, AlertCircle } from "lucide-react";
import Button from "@/shared/components/Button/Button";
import Input from "@/shared/components/Input/Input";
import Select from "@/shared/components/Select/Select";
import { useUnitsQuery } from "../hooks/inventory.queries";
import { useCreateMaterial } from "../hooks/inventory.mutations";
import "./CompositeMaterialModal.css";

export default function CompositeMaterialModal({ isOpen, onClose, rawMaterials = [], onCreated }) {
  const unitsQuery = useUnitsQuery();
  const units = unitsQuery.data || [];
  const createMutation = useCreateMaterial({
    onSuccess: () => {
      if (onCreated) onCreated();
      onClose();
    }
  });

  const [name, setName] = useState("");
  const [largeUnitId, setLargeUnitId] = useState("");
  const [smallUnitId, setSmallUnitId] = useState("");
  const [conversionFactor, setConversionFactor] = useState("1000");
  const [smallQuantityStep, setSmallQuantityStep] = useState("1");
  const [minStockLarge, setMinStockLarge] = useState("5");
  const [expiryAlertDays, setExpiryAlertDays] = useState("7");
  const [ingredients, setIngredients] = useState([
    { materialId: "", quantitySmall: "" }
  ]);
  const [error, setError] = useState("");

  if (!isOpen) return null;

  const handleAddIngredient = () => {
    setIngredients([...ingredients, { materialId: "", quantitySmall: "" }]);
  };

  const handleRemoveIngredient = (index) => {
    if (ingredients.length > 1) {
      setIngredients(ingredients.filter((_, i) => i !== index));
    }
  };

  const handleIngredientChange = (index, field, value) => {
    const updated = [...ingredients];
    updated[index] = { ...updated[index], [field]: value };
    setIngredients(updated);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError("");

    if (!name.trim()) {
      setError("يرجى إدخال اسم المادة المركبة");
      return;
    }
    if (!largeUnitId || !smallUnitId) {
      setError("يرجى تحديد الوحدات القياسية");
      return;
    }

    const validIngredients = ingredients.filter(
      (ing) => ing.materialId && Number(ing.quantitySmall) > 0
    );

    if (validIngredients.length === 0) {
      setError("يرجى إضافة مكون واحد على الأقل للمادة المركبة بكمية صحيحة");
      return;
    }

    const payload = {
      name: name.trim(),
      category: "BEVERAGE_INGREDIENT",
      largeUnitId,
      smallUnitId,
      conversionFactor,
      smallQuantityStep,
      minStockSmall: String(Number(minStockLarge || 0) * Number(conversionFactor || 1)),
      expiryAlertDays: Number(expiryAlertDays) || 7,
      isComposite: true,
      compositeRecipe: validIngredients.map((ing) => ({
        materialId: ing.materialId,
        quantitySmall: String(ing.quantitySmall)
      }))
    };

    createMutation.mutate(payload, {
      onError: (err) => {
        setError(err.messageAr || err.message || "فشل حفظ المادة المركبة");
      }
    });
  };

  const materialOptions = rawMaterials.map((m) => ({
    value: m.id,
    label: `${m.name} (${m.stockSmall || 0})`
  }));

  const unitOptions = units.map((u) => ({
    value: u.value,
    label: u.label
  }));

  return (
    <div
      className="composite-modal-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !createMutation.isPending) onClose();
      }}
    >
      <div className="composite-modal-card">
        <header className="composite-modal-header">
          <div className="icon-wrap">
            <Layers size={20} />
          </div>
          <h3>تحضير مادة خام مركبة (مُصنّعة داخلياً)</h3>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            disabled={createMutation.isPending}
            aria-label="إغلاق"
          >
            <X size={18} />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="composite-modal-body">
          {error && (
            <div className="composite-error-box" role="alert">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          <div className="composite-form-row">
            <Input
              label="اسم المادة المركبة *"
              placeholder="مثال: صوص فانيليا مجهز، سيرب لافندر، خلطة توابل"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="composite-form-grid-2">
            <Select
              label="الوحدة الكبيرة *"
              value={largeUnitId}
              onChange={(e) => setLargeUnitId(e.target.value)}
              options={unitOptions}
              placeholder="اختر الوحدة الكبيرة"
              required
            />
            <Select
              label="الوحدة الصغيرة *"
              value={smallUnitId}
              onChange={(e) => setSmallUnitId(e.target.value)}
              options={unitOptions}
              placeholder="اختر الوحدة الصغيرة"
              required
            />
          </div>

          <div className="composite-form-grid-3">
            <Input
              label="معامل التحويل *"
              type="number"
              min="1"
              value={conversionFactor}
              onChange={(e) => setConversionFactor(e.target.value)}
              required
            />
            <Input
              label="حد التنبيه (كبيرة) *"
              type="number"
              min="0"
              value={minStockLarge}
              onChange={(e) => setMinStockLarge(e.target.value)}
              required
            />
            <Input
              label="أيام التنبيه بالصلاحية *"
              type="number"
              min="1"
              value={expiryAlertDays}
              onChange={(e) => setExpiryAlertDays(e.target.value)}
              required
            />
          </div>

          <div className="ingredients-section">
            <div className="ingredients-header">
              <h4>المكونات والخامات الداخلة في التحضير</h4>
              <button
                type="button"
                className="btn-add-ingredient"
                onClick={handleAddIngredient}
                disabled={createMutation.isPending}
              >
                <Plus size={14} />
                <span>إضافة مكون</span>
              </button>
            </div>

            <div className="ingredients-list">
              {ingredients.map((ing, idx) => (
                <div key={idx} className="ingredient-row">
                  <div className="ing-col select-col">
                    <Select
                      placeholder="اختر الخامة الأساسية"
                      value={ing.materialId}
                      onChange={(e) => handleIngredientChange(idx, "materialId", e.target.value)}
                      options={materialOptions}
                    />
                  </div>
                  <div className="ing-col qty-col">
                    <Input
                      type="number"
                      placeholder="الكمية (بالصغيرة)"
                      value={ing.quantitySmall}
                      onChange={(e) => handleIngredientChange(idx, "quantitySmall", e.target.value)}
                      min="0.001"
                      step="any"
                    />
                  </div>
                  <button
                    type="button"
                    className="btn-remove-ing"
                    onClick={() => handleRemoveIngredient(idx)}
                    disabled={ingredients.length <= 1 || createMutation.isPending}
                    title="حذف المكون"
                  >
                    <X size={15} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <footer className="composite-modal-footer">
            <button
              type="button"
              className="btn-cancel"
              onClick={onClose}
              disabled={createMutation.isPending}
            >
              إلغاء
            </button>
            <Button
              type="submit"
              loading={createMutation.isPending}
              style={{ borderRadius: 0 }}
            >
              حفظ وتعريف المادة المركبة
            </Button>
          </footer>
        </form>
      </div>
    </div>
  );
}
