import React, { useState, useEffect, useMemo } from "react";
import {
  ChevronLeft,
  Bot,
  Coffee,
  PlusCircle,
  Trash2,
  Minus,
  Plus,
  ShoppingCart,
  Check,
} from "lucide-react";
import "../styles/ProductDetails.css";
import logo from "@/assets/images/new-logo.jpeg";

// Wrapper: keeps hooks out of the "closed" path (React requires the same hooks
// on every render — returning before useState/useEffect used to crash on close).
export default function ProductDetailsModal(props) {
  if (!props.isOpen || !props.product) return null;
  // key resets the whole customization state whenever a different product opens.
  return <ProductDetailsModalContent key={String(props.product.id)} {...props} />;
}

function ProductDetailsModalContent({
  product,
  onClose,
  onAddToCart,
  onOpenCart,
  onOpenAiBot,
}) {
  // Real catalog data only — no fabricated sizes/types/addons.
  const types = Array.isArray(product?.types) ? product.types : [];
  const flatSizes = Array.isArray(product?.sizes) ? product.sizes : [];
  const addons = Array.isArray(product?.addons) ? product.addons : [];
  const variants = Array.isArray(product?.variants) ? product.variants : [];

  const [selectedType, setSelectedType] = useState(types[0]?.id ?? null);
  const [selectedSize, setSelectedSize] = useState(null);
  const [selectedAddons, setSelectedAddons] = useState([]);
  const [quantity, setQuantity] = useState(1);

  const currentType = useMemo(
    () => types.find((t) => String(t.id) === String(selectedType)) || null,
    [types, selectedType]
  );

  // Sizes that belong to the selected type only. If the product has no types,
  // or the backend did not split the sizes per type, the flat list is used.
  const typeSizes = useMemo(() => {
    if (!currentType) return flatSizes;
    const variant = variants.find((v) => String(v.type) === String(currentType.name));
    // A type the backend did not give any sizes ⇒ no sizes section at all.
    if (!variant) return variants.length ? [] : flatSizes;
    return variant.sizes.map((s) => ({
      ...s,
      volume: s.volume || "",
      priceDiff: Number(s.price) - Number(product.price || 0),
    }));
  }, [currentType, variants, flatSizes, product.price]);

  // Keep the selected size valid for the current type; auto-pick a default.
  useEffect(() => {
    if (!typeSizes.length) {
      setSelectedSize(null);
      return;
    }
    setSelectedSize((prev) =>
      typeSizes.some((s) => String(s.id) === String(prev))
        ? prev
        : typeSizes[Math.min(1, typeSizes.length - 1)]?.id ?? null
    );
  }, [typeSizes]);

  const selectedAddonObjects = useMemo(
    () => selectedAddons.map((id) => addons.find((a) => String(a.id) === String(id))).filter(Boolean),
    [selectedAddons, addons]
  );

  // Toggle Add-on
  const handleToggleAddon = (addonId) => {
    setSelectedAddons((prev) =>
      prev.includes(addonId)
        ? prev.filter((id) => id !== addonId)
        : [...prev, addonId]
    );
  };

  // Reset/Clear Options
  const handleReset = () => {
    setSelectedType(types[0]?.id ?? null);
    setSelectedSize(null);
    setSelectedAddons([]);
    setQuantity(1);
  };

  // Dynamic Price Calculation (size price is absolute when the backend sends one)
  const finalUnitPrice = useMemo(() => {
    const basePrice = Number(product.price) || 0;
    const sizeObj = typeSizes.find((s) => String(s.id) === String(selectedSize));
    const unitBase =
      sizeObj && Number(sizeObj.price) > 0
        ? Number(sizeObj.price)
        : basePrice + Number(sizeObj?.priceDiff ?? 0);
    const addonsTotal = selectedAddonObjects.reduce(
      (sum, addon) => sum + (Number(addon.price) || 0),
      0
    );
    return Math.max(0, Math.round((unitBase + addonsTotal) * 100) / 100);
  }, [product.price, selectedSize, selectedAddonObjects, typeSizes]);

  const totalCalculatedPrice = finalUnitPrice * quantity;

  // Handle Add To Cart and/or open cart
  const handleAddAndProceedToCart = () => {
    const sizeObj = typeSizes.find((s) => String(s.id) === String(selectedSize));
    const typeObj = currentType;
    const customizedItem = {
      ...product,
      id: `${product.id}-${selectedType ?? "default"}-${selectedSize ?? "default"}-${[...selectedAddons].sort().join("-")}`,
      originalId: product.id,
      productId: product.id,
      productSizeId: sizeObj?.productSizeId ?? sizeObj?.id,
      name: product.name,
      price: finalUnitPrice,
      quantity: quantity,
      image: product.image,
      customizations: {
        typeId: selectedType,
        type: typeObj?.name || product.type || "",
        sizeId: sizeObj?.productSizeId ?? sizeObj?.id ?? selectedSize,
        size: sizeObj?.name || "",
        addons: selectedAddonObjects.map((addon) => ({
          id: addon.productAddonId ?? addon.id,
          name: addon.name,
          price: addon.price,
        })),
      },
    };

    if (onAddToCart) {
      onAddToCart(customizedItem);
    }
    if (onOpenCart) {
      onOpenCart();
    } else if (onClose) {
      onClose();
    }
  };

  // Default product image fallback to caramel macchiato cup style
  const productImage = product.image || "https://images.unsplash.com/photo-1517701550927-30cf4ba1dba5?auto=format&fit=crop&w=600&q=80";

  return (
    <div className="pd-modal-backdrop" onClick={onClose}>
      <div className="pd-modal-content" onClick={(e) => e.stopPropagation()}>
        {/* 1. Header Bar: Back Arrow | 404 COFFEE Logo | Ask Waiter 404 Button */}
        <header className="pd-header-bar">
          <button
            type="button"
            className="pd-back-btn"
            onClick={onClose}
            aria-label="الرجوع للقائمة"
            title="رجوع"
          >
            <ChevronLeft size={22} />
          </button>

          <div className="pd-brand-center">
            <div className="pd-brand-logo-wrap">
              <img src={logo} alt="404 Caffee" />
            </div>
          </div>

          <button
            type="button"
            className="pd-ask-waiter-btn"
            onClick={onOpenAiBot}
          >
            <div className="pd-ask-waiter-texts">
              <span className="pd-ask-waiter-title">اسأل ويتر 404</span>
              <span className="pd-ask-waiter-subtitle">مساعدك الذكي</span>
            </div>
            <div className="pd-ask-waiter-icon-wrap">
              <Bot size={15} />
            </div>
          </button>
        </header>

        {/* Scrollable Center Content */}
        <div className="pd-scrollable-body">
          {/* 2. Hero Product Presentation (Split horizontally) */}
          <section className="pd-hero-presentation">
            <div className="pd-hero-cup-stage">
              <img
                src={productImage}
                alt={product.name}
                className="pd-hero-cup-img"
                referrerPolicy="no-referrer"
              />
              <div className="pd-hero-cup-brand-stamp">
                <span className="brand-404">404</span>
                <span className="brand-coffee">COFFEE</span>
              </div>
            </div>

            <div className="pd-hero-text-details">
              <h1 className="pd-hero-title">{product.name}</h1>
              <p className="pd-hero-desc">
                {product.description || "اسبريسو مع حليب مبخر وصلصة كراميل"}
              </p>
              <div className="pd-hero-price-row">
                <span className="pd-hero-price-val">{finalUnitPrice}</span>
                <span className="pd-hero-price-cur">EGP</span>
              </div>
            </div>
          </section>

          {/* Customization Options Body */}
          <div className="pd-options-body">
            {/* Section 1: النوع — hidden when the product has no types */}
            {types.length > 0 && (
              <section className="pd-section-card">
                <div className="pd-section-header">
                  <Coffee size={18} className="pd-section-icon" />
                  <h3 className="pd-section-title">النوع</h3>
                </div>
                <div className="pd-sugar-pills-row">
                  {types.map((type, index) => {
                    const isSelected = String(selectedType) === String(type.id);
                    return (
                      <button
                        type="button"
                        key={type.id ?? `type-${index}`}
                        className={`pd-sugar-pill ${isSelected ? "active" : ""}`}
                        onClick={() => setSelectedType(type.id)}
                      >
                        {isSelected && <div className="pd-check-pill"><Check size={10} strokeWidth={3} /></div>}
                        <span>{type.name}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Section 2: الحجم — only the sizes of the selected type, hidden when none */}
            {typeSizes.length > 0 && (
              <section className="pd-section-card">
                <div className="pd-section-header">
                  <Coffee size={18} className="pd-section-icon" />
                  <h3 className="pd-section-title">الحجم</h3>
                </div>

                <div className="pd-sizes-grid">
                  {typeSizes.map((size, index) => {
                    const isSelected = String(selectedSize) === String(size.id);
                    return (
                      <div
                        key={size.id ?? `size-${index}`}
                        className={`pd-size-card ${isSelected ? "active" : ""}`}
                        onClick={() => setSelectedSize(size.id)}
                      >
                        {isSelected && (
                          <div className="pd-check-badge">
                            <Check size={11} strokeWidth={3} />
                          </div>
                        )}
                        <span className="pd-size-name">{size.name}</span>
                        {size.volume && <span className="pd-size-volume">{size.volume}</span>}
                        {Number(size.priceDiff) !== 0 && (
                          <span className="pd-size-price-diff">
                            {Number(size.priceDiff) > 0 ? `+${size.priceDiff} EGP` : `${size.priceDiff} EGP`}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Section 3: إضافات — hidden when the product has no add-ons */}
            {addons.length > 0 && (
              <section className="pd-section-card">
                <div className="pd-section-header">
                  <PlusCircle size={18} className="pd-section-icon" />
                  <h3 className="pd-section-title">إضافات</h3>
                </div>

                <div className="pd-addons-grid">
                  {addons.map((addon, index) => {
                    const isSelected = selectedAddons.includes(addon.id);
                    return (
                      <div
                        key={addon.id ?? `addon-${index}`}
                        className={`pd-addon-card ${isSelected ? "active" : ""}`}
                        onClick={() => handleToggleAddon(addon.id)}
                      >
                        {addon.image && (
                          <div className="pd-addon-img-wrap">
                            <img
                              src={addon.image}
                              alt={addon.name}
                              className="pd-addon-thumb"
                              referrerPolicy="no-referrer"
                            />
                          </div>
                        )}
                        <span className="pd-addon-title">{addon.name}</span>
                        <span className="pd-addon-price">+{addon.price} EGP</span>
                        <div className="pd-addon-checkbox-box">
                          {isSelected && <Check size={12} strokeWidth={3} />}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Only the add-ons the customer actually picked are listed here */}
                {selectedAddonObjects.length > 0 && (
                  <div className="pd-selected-addons">
                    <span className="pd-selected-addons-title">الإضافات المختارة:</span>
                    {selectedAddonObjects.map((addon) => (
                      <div key={`selected-${addon.id}`} className="pd-selected-addon-row">
                        <span className="pd-selected-addon-name">{addon.name}</span>
                        <span className="pd-selected-addon-price">+{addon.price} EGP</span>
                        <button
                          type="button"
                          className="pd-selected-addon-remove"
                          onClick={() => handleToggleAddon(addon.id)}
                        >
                          إزالة
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Section 4: الكمية (Quantity Controller) */}
            <section className="pd-section-card pd-quantity-row-card">
              <div className="pd-quantity-controller">
                <button
                  type="button"
                  className="pd-trash-btn"
                  onClick={handleReset}
                  title="إعادة تعيين الخيارات"
                  aria-label="حذف"
                >
                  <Trash2 size={16} />
                </button>

                <button
                  type="button"
                  className="pd-qty-btn"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  aria-label="إنقاص الكمية"
                >
                  <Minus size={16} />
                </button>

                <span className="pd-qty-display-number">{quantity}</span>

                <button
                  type="button"
                  className="pd-qty-btn"
                  onClick={() => setQuantity((q) => q + 1)}
                  aria-label="زيادة الكمية"
                >
                  <Plus size={16} />
                </button>
              </div>

              <span className="pd-quantity-label-title">الكمية</span>
            </section>

          </div>
        </div>

        {/* 7. Sticky Bottom Summary & Shopping Cart Bar */}
        <footer className="pd-bottom-action-bar">
          <div className="pd-bottom-summary-info">
            <div className="pd-bottom-count-row">
              <span className="pd-bottom-count-label">عدد المنتجات:</span>
              <span className="pd-bottom-count-badge">{quantity} {quantity === 1 ? "منتج" : "منتجات"}</span>
            </div>
            <div className="pd-bottom-price-main">
              <span className="pd-bottom-price-label">إجمالي السعر:</span>
              <span className="pd-bottom-price-amount">{totalCalculatedPrice}</span>
              <span className="pd-bottom-price-currency">EGP</span>
            </div>
            <span className="pd-bottom-vat-hint">يشمل ضريبة القيمة المضافة</span>
          </div>

          <button
            type="button"
            className="pd-bottom-add-btn"
            onClick={handleAddAndProceedToCart}
          >
            <div className="pd-bottom-add-btn-texts">
              <span className="pd-bottom-add-title">اضافة الي سلة المشتريات</span>
              <span className="pd-bottom-add-table-sub">إضافة ومتابعة الطلب</span>
            </div>
            <div className="pd-cart-icon-wrapper">
              <ShoppingCart size={19} />
              <span className="pd-cart-btn-bubble">{quantity}</span>
            </div>
          </button>
        </footer>
      </div>
    </div>
  );
}
