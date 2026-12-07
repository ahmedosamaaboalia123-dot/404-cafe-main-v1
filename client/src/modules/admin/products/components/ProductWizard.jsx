import { useMemo, useRef, useState } from "react";
import { useProductsScreen } from "../hooks/product.queries";
import { useCreateProduct } from "../hooks/product.mutations";
import { useDeleteMedia } from "../hooks/media.hooks";
import { productsApi } from "../api/products.api";
import { firstProductFormError, productFormSchema, productSizeSchema } from "../schemas/product.schema";
import MediaPicker from "./MediaPicker";
import "./ProductWizard.css";

function extractId(data, keys = ["id"]) {
  if (!data || typeof data !== "object") return null;
  const nested = [data, data.product, data.type, data.size, data.recipe, data.addon].filter(Boolean);
  for (const source of nested) {
    for (const key of keys) {
      if (source?.[key] !== undefined && source?.[key] !== null && String(source[key]).trim() !== "") {
        return String(source[key]);
      }
    }
  }
  return null;
}

const ARCHETYPES = [
  {
    id: "SIMPLE",
    title: "منتج بسيط (سعر موحد)",
    hint: "صنف بحجم وسعر واحد مباشر بدون تعقيد الأنواع المتعددة.",
  },
  {
    id: "VARIANT_MATRIX",
    title: "مصفوفة أنواع وأحجام",
    hint: "مشروبات أو أصناف متعددة الأنواع (ساخن/بارد) والأحجام والوصفات.",
  },
  {
    id: "RETAIL",
    title: "منتج معبأ / تجزئة (باركود)",
    hint: "عبوة جاهزة للبيع السريع بالكاشير عبر قارئ الباركود أو الكود (SKU).",
  },
];

export default function ProductWizard({ onFinished }) {
  const [basic, setBasic] = useState({
    name: "",
    categoryId: "",
    description: "",
    archetype: "VARIANT_MATRIX",
    sku: "",
    barcode: "",
    initialSizeName: "موحد",
    initialSellingPrice: "",
    isVisibleInMenu: true,
    status: "ACTIVE",
    imageId: null,
    imageUrl: null,
  });
  const [basicError, setBasicError] = useState("");
  const [isSavingSize, setIsSavingSize] = useState(false);
  const freshImage = useRef(null);

  const categoriesQuery = useProductsScreen({ page: 1, limit: 10 });
  const categories = useMemo(
    () => categoriesQuery.data?.filters?.categories || [],
    [categoriesQuery.data]
  );

  const createProduct = useCreateProduct();
  const deleteMedia = useDeleteMedia();

  const discardFreshImage = () => {
    const fresh = freshImage.current;
    freshImage.current = null;
    setBasic((current) => ({ ...current, imageId: null, imageUrl: null }));
    if (!fresh?.id) return;
    deleteMedia.mutate(
      { mediaId: fresh.id, expectedVersion: Number(fresh.version ?? 0) },
      { onError: () => {} }
    );
  };

  const categoryOptions = useMemo(
    () =>
      categories
        .filter((item) => item.isActive !== false)
        .map((item) => ({ value: String(item.id), label: item.name })),
    [categories]
  );

  const isDirectPricingArchetype = basic.archetype === "SIMPLE" || basic.archetype === "RETAIL";

  const submitBasic = (event) => {
    event.preventDefault();
    createProduct.resetAttempt();
    setBasicError("");

    const payload = {
      name: basic.name.trim(),
      categoryId: String(basic.categoryId),
      archetype: basic.archetype,
      sku: basic.sku.trim() ? basic.sku.trim() : null,
      barcode: basic.barcode.trim() ? basic.barcode.trim() : null,
      description: basic.description.trim() ? basic.description.trim() : undefined,
      isVisibleInMenu: Boolean(basic.isVisibleInMenu),
      status: basic.status === "INACTIVE" ? "INACTIVE" : "ACTIVE",
      ...(basic.imageId ? { imageId: String(basic.imageId) } : {}),
    };

    const parsed = productFormSchema.safeParse(payload);
    if (!parsed.success) {
      setBasicError(firstProductFormError(parsed));
      return;
    }

    let parsedInitialSize = null;
    if (isDirectPricingArchetype && String(basic.initialSellingPrice).trim() !== "") {
      const sizeCheck = productSizeSchema.safeParse({
        name: basic.initialSizeName.trim() || "موحد",
        sellingPrice: String(basic.initialSellingPrice).trim(),
        sku: basic.sku.trim() ? basic.sku.trim() : null,
        barcode: basic.barcode.trim() ? basic.barcode.trim() : null,
        sortOrder: 0,
      });
      if (!sizeCheck.success) {
        setBasicError(firstProductFormError(sizeCheck));
        return;
      }
      parsedInitialSize = sizeCheck.data;
    }

    createProduct.mutate(parsed.data, {
      onSuccess: async (data) => {
        const id = extractId(data) || extractId(data?.data);
        if (!id) {
          setBasicError("تم الإنشاء لكن تعذر قراءة معرف المنتج — حدّث القائمة وافتح التفاصيل");
          return;
        }
        freshImage.current = null;
        if (parsedInitialSize) {
          try {
            setIsSavingSize(true);
            await productsApi.createSize(
              String(id),
              parsedInitialSize,
              `wizard-size:${id}:${Date.now()}`
            );
          } catch {
            // Product was created; user can adjust size on details page
          } finally {
            setIsSavingSize(false);
          }
        }
        onFinished?.(String(id));
      },
      onError: () => discardFreshImage(),
    });
  };

  return (
    <form className="product-wizard-split-workspace" onSubmit={submitBasic}>
      {/* Right Sidebar Column (320px) */}
      <aside className="wizard-sidebar-panel">
        {/* Archetype Card */}
        <div className="wizard-panel-card">
          <div className="panel-card-header">
            <span className="panel-card-title">نمط الصنف (Archetype)</span>
          </div>
          <div className="wizard-archetypes-vertical" role="radiogroup" aria-label="نمط الصنف">
            {ARCHETYPES.map((arch) => {
              const active = basic.archetype === arch.id;
              return (
                <button
                  key={arch.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`wizard-archetype-card ${active ? "is-selected" : ""}`}
                  onClick={() => setBasic((prev) => ({ ...prev, archetype: arch.id }))}
                >
                  <div className="archetype-card-head">
                    <span className={`archetype-radio-dot ${active ? "is-active" : ""}`} />
                    <strong className="archetype-title">{arch.title}</strong>
                  </div>
                  <span className="archetype-hint">{arch.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Media Card */}
        <div className="wizard-panel-card">
          <div className="panel-card-header">
            <span className="panel-card-title">صورة المنتج</span>
            <span className="panel-badge-sub">اختياري</span>
          </div>
          <div className="wizard-media-wrapper">
            <MediaPicker
              value={basic.imageId}
              imageUrl={basic.imageUrl}
              onChange={(id, meta = {}) => {
                freshImage.current =
                  meta.fresh && id ? { id: String(id), version: meta.version } : null;
                setBasic((current) => ({ ...current, imageId: id, imageUrl: meta.url ?? null }));
              }}
            />
          </div>
        </div>

        {/* Status & Actions Card */}
        <div className="wizard-panel-card wizard-actions-card">
          <div className="panel-card-header">
            <span className="panel-card-title">النشر وحفظ الصنف</span>
          </div>

          <div className="wizard-sidebar-controls">
            <label className="wizard-field-label">
              <span>حالة المنتج</span>
              <select
                className="wizard-select-input"
                value={basic.status}
                onChange={(event) => setBasic({ ...basic, status: event.target.value })}
              >
                <option value="ACTIVE">نشط (متاح للبيع)</option>
                <option value="INACTIVE">موقوف (مسودة أو معطل)</option>
              </select>
            </label>

            <label className="wizard-checkbox-label">
              <input
                type="checkbox"
                className="wizard-checkbox"
                checked={basic.isVisibleInMenu}
                onChange={(event) => setBasic({ ...basic, isVisibleInMenu: event.target.checked })}
              />
              <span className="checkbox-text">إظهار الصنف في قائمة طعام الكاشير والمنيو</span>
            </label>
          </div>

          {(basicError || createProduct.error) && (
            <div className="wizard-alert-error" role="alert">
              {basicError || createProduct.error?.message || "تعذر إنشاء المنتج"}
            </div>
          )}

          <button
            type="submit"
            className="wizard-submit-btn"
            disabled={createProduct.isPending || isSavingSize}
          >
            {createProduct.isPending || isSavingSize ? "جاري الإنشاء..." : "إنشاء وفتح التفاصيل"}
          </button>
        </div>
      </aside>

      {/* Main Workspace Column (1fr) */}
      <div className="wizard-main-workspace">
        <div className="wizard-panel-card main-fields-card">
          <div className="panel-card-header">
            <span className="panel-card-title">البيانات الأساسية للصنف</span>
            <span className="panel-badge-sub">معلومات الهوية والتصنيف</span>
          </div>

          <div className="wizard-form-dense-grid">
            {/* Name and Category */}
            <div className="form-row-2col">
              <label className="wizard-field-label flex-grow-2">
                <span className="label-required">اسم المنتج *</span>
                <input
                  className="wizard-text-input"
                  placeholder="مثال: كابتشينو دوبل / كرواسون جبنة"
                  value={basic.name}
                  onChange={(event) => setBasic({ ...basic, name: event.target.value })}
                />
              </label>
              <label className="wizard-field-label flex-grow-1">
                <span className="label-required">القسم *</span>
                <select
                  className="wizard-select-input"
                  value={basic.categoryId}
                  onChange={(event) => setBasic({ ...basic, categoryId: event.target.value })}
                >
                  <option value="">اختر القسم التابع له الصنف</option>
                  {categoryOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* SKU and Barcode */}
            <div className="form-row-2col">
              <label className="wizard-field-label">
                <span>كود الصنف (SKU - اختياري)</span>
                <input
                  className="wizard-text-input tabular-nums"
                  placeholder="مثال: ESP-SGL"
                  value={basic.sku}
                  onChange={(event) => setBasic({ ...basic, sku: event.target.value })}
                />
              </label>
              <label className="wizard-field-label">
                <span>الباركود (Barcode - اختياري)</span>
                <input
                  className="wizard-text-input tabular-nums"
                  placeholder="مثال: 6221234567890"
                  value={basic.barcode}
                  onChange={(event) => setBasic({ ...basic, barcode: event.target.value })}
                />
              </label>
            </div>

            {/* Direct Pricing if SIMPLE or RETAIL */}
            {isDirectPricingArchetype && (
              <div className="wizard-pricing-nested-card">
                <div className="nested-card-title">
                  <span>التسعير المباشر للصنف البسيط / المعبأ</span>
                  <span className="nested-card-sub">ينشئ النوع والحجم الافتراضي فور الحفظ</span>
                </div>
                <div className="form-row-2col">
                  <label className="wizard-field-label">
                    <span>مسمى الحجم الافتراضي</span>
                    <input
                      className="wizard-text-input"
                      value={basic.initialSizeName}
                      placeholder="مثال: موحد أو عادي"
                      onChange={(event) => setBasic({ ...basic, initialSizeName: event.target.value })}
                    />
                  </label>
                  <label className="wizard-field-label">
                    <span className="label-required">سعر البيع المباشر (ج.م) *</span>
                    <input
                      className="wizard-text-input tabular-nums"
                      inputMode="decimal"
                      placeholder="مثال: 45.00"
                      value={basic.initialSellingPrice}
                      onChange={(event) =>
                        setBasic({ ...basic, initialSellingPrice: event.target.value })
                      }
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Description */}
            <label className="wizard-field-label">
              <span>الوصف والمكونات (اختياري)</span>
              <textarea
                className="wizard-textarea-input"
                rows={4}
                placeholder="وصف مختصر لمكونات الصنف أو طريقة التقديم..."
                value={basic.description}
                onChange={(event) => setBasic({ ...basic, description: event.target.value })}
              />
            </label>
          </div>

          {/* Info notice box */}
          <div className="wizard-info-banner">
            <span className="info-icon">ℹ</span>
            <span className="info-text">
              {isDirectPricingArchetype
                ? "سيتم إنشاء النوع الافتراضي والحجم بالسعر المحدد تلقائياً فور الحفظ، ويمكنك لاحقاً ضبط الوصفات والتكلفة من تفاصيل الصنف."
                : "نمط مصفوفة الأنواع والأحجام: بعد الحفظ ستنتقل مباشرة لشاشة تفاصيل المنتج لإضافة الأنواع (ساخن/بارد) والأحجام والوصفات والإضافات."}
            </span>
          </div>
        </div>
      </div>
    </form>
  );
}
