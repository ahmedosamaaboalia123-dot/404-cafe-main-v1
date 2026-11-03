import React, { useEffect, useState, useMemo } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Bot, Sparkles, Coffee } from "lucide-react";
// Mock categories/products kept only for reference — real catalog is source of truth
import { FILTER_OPTIONS } from "../data/menuData";
import MenuHeader from "../components/MenuHeader";
import MenuCategoryNav from "../components/MenuCategoryNav";
import MenuFilterSidebar from "../components/MenuFilterSidebar";
import MenuProductGrid from "../components/MenuProductGrid";
import MenuFloatingCartBar from "../components/MenuFloatingCartBar";
import ProductDetailsModal from "../../product-details/components/ProductDetailsModal";
import OrderCheckoutModal from "../../checkout/components/OrderCheckoutModal";
import OrderSuccessModal from "../../checkout/components/OrderSuccessModal";
import { useCreatePublicOrder } from "../../checkout/hooks/useCreatePublicOrder";
import { getPublicMenu, getPublicCategories, getTopProducts, isCatalogFromBackend } from "@/services/catalogService";
import { customerOrdersApi } from "../../api/customerOrders.api";
import { customerStorage } from "../../services/customerStorage";

// Shared/Main page modals for seamless full functionality
import CartDrawer from "../../main-page/components/CartDrawer";
import CustomerNavDrawer from "../../main-page/components/CustomerNavDrawer";
import AiBotModal from "../../main-page/components/AiBotModal";
import NotificationsModal from "../../main-page/components/NotificationsModal";
import TrackOrdersModal from "../../main-page/components/TrackOrdersModal";
import CustomerFooter from "../../main-page/components/CustomerFooter"

import "../styles/MenuPage.css";
import "../../main-page/styles/CustomerMainPage.css";

// Builds category pills from the live catalog items. If no items exist yet we
// expose a single "الكل" fallback pill so the screen never blocks.
function buildCatalogCategories(items = []) {
  const byId = new Map();
  items.forEach((p) => {
    // Prefer the real backend category id so every product section keeps its
    // own pill instead of collapsing into the 5 legacy buckets.
    const rawId = p?.categoryId ?? p?.category;
    const id = rawId != null ? String(rawId).trim() : "";
    if (!id || byId.has(id)) return;
    byId.set(id, {
      id,
      title: p.categoryName || "قسم",
      englishTitle: "",
      icon: "Coffee",
      legacyId: p.category,
    });
  });
  return Array.from(byId.values());
}

export default function MenuPage({ tableMode = false, tableNumberOverride, onTableRequestWaiter }) {
  const createOrder = useCreatePublicOrder();
  const navigate = useNavigate();
  const { tableId } = useParams();
  const tableNumber = Number(tableNumberOverride || tableId) || 4;
  const [queryParams] = useSearchParams();
  const addToOrderNumber = queryParams.get("addTo");
  const homePath = tableMode ? `/table/${tableNumber}` : "/";
  const menuPath = tableMode ? `/table/${tableNumber}/menu` : "/menu";
  const ordersPath = tableMode ? `/table/${tableNumber}/orders` : "/customer/orders";
  // The barista page only exists for the customer site; the table nav drawer
  // hides the chatbot entry in table mode so this never points at a 404.
  const chatbotPath = "/customer/chatbot";

  // Category State — default "all" shows every product
  const [activeCategory, setActiveCategory] = useState(queryParams.get("category") || "all");

  // Filters State (maxPrice = null → follow the live catalog's highest price)
  const [selectedTypes, setSelectedTypes] = useState([]);
  const [selectedSugars, setSelectedSugars] = useState([]);
  const [maxPrice, setMaxPrice] = useState(null);
  const [onlyBestSellers, setOnlyBestSellers] = useState(false);
  const [searchQuery, setSearchQuery] = useState(queryParams.get("search") || "");
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  // Favorites
  const [favorites, setFavorites] = useState(["mocha_404", "spanish_latte"]);

  // Cart State (Initialized with 2 items matching the screenshot: Spanish Latte 65 EGP + Caramel Macchiato 70 EGP = 135 EGP)
  const [cartItems, setCartItems] = useState(() => {
    if (!tableMode) {
      try {
        return JSON.parse(localStorage.getItem("404_customer_cart_v1") || "[]");
      } catch {
        return [];
      }
    }
    try {
      return JSON.parse(localStorage.getItem(`404_table_cart_${tableNumber}`) || "[]");
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (tableMode) return;
    try {
      localStorage.setItem("404_customer_cart_v1", JSON.stringify(cartItems));
    } catch {}
  }, [cartItems, tableMode]);

  useEffect(() => {
    if (!tableMode) return;
    localStorage.setItem(`404_table_cart_${tableNumber}`, JSON.stringify(cartItems));
    window.dispatchEvent(new CustomEvent("table-cart-updated", { detail: { tableNumber, items: cartItems } }));
  }, [cartItems, tableMode, tableNumber]);

  // Modal States
  const [selectedProductForDetails, setSelectedProductForDetails] = useState(null);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isMenuDrawerOpen, setIsMenuDrawerOpen] = useState(false);
  const [isAiBotOpen, setIsAiBotOpen] = useState(false);
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isTrackOrdersOpen, setIsTrackOrdersOpen] = useState(false);
  const [orderToast, setOrderToast] = useState(null);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [completedOrder, setCompletedOrder] = useState(null);

  // Live catalog from the backend POS (shared for customer + table).
  const [catalog, setCatalog] = useState(null);
  const [catalogLoading, setCatalogLoading] = useState(() => !isCatalogFromBackend());
  const [catalogCategories, setCatalogCategories] = useState(null);
  const [bestSellerIds, setBestSellerIds] = useState(null);

  useEffect(() => {
    let cancelled = false;
    getPublicMenu().then((res) => {
      if (cancelled) return;
      setCatalog(res);
      setCatalogLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  // Real "most ordered" product ids from the backend (drives the best-seller
  // filter and the "الأكثر طلباً" badge on product cards).
  useEffect(() => {
    let cancelled = false;
    getTopProducts({ limit: 8 }).then((tops) => {
      if (cancelled) return;
      setBestSellerIds(new Set((Array.isArray(tops) ? tops : []).map((t) => String(t.productId))));
    });
    return () => { cancelled = true; };
  }, []);

  // Real product sections from the backend (used to label category pills).
  useEffect(() => {
    let cancelled = false;
    getPublicCategories().then((res) => {
      if (cancelled) return;
      setCatalogCategories(res);
    });
    return () => { cancelled = true; };
  }, []);

  // Toggle filter types
  const handleToggleType = (typeValue) => {
    setSelectedTypes((prev) =>
      prev.includes(typeValue)
        ? prev.filter((t) => t !== typeValue)
        : [...prev, typeValue]
    );
  };

  // Toggle sugar levels
  const handleToggleSugar = (sugarValue) => {
    setSelectedSugars((prev) =>
      prev.includes(sugarValue)
        ? prev.filter((s) => s !== sugarValue)
        : [...prev, sugarValue]
    );
  };

  // Reset Filters
  const handleResetFilters = () => {
    setSelectedTypes([]);
    setSelectedSugars([]);
    setMaxPrice(null);
    setOnlyBestSellers(false);
    setSearchQuery("");
  };

  // Favorites toggle
  const handleToggleFavorite = (productId) => {
    setFavorites((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId]
    );
  };

  // Cart operations
  const handleAddToCart = (product) => {
    // Open product details modal for deep customization as shown in mockup
    setSelectedProductForDetails(product);
  };

  const handleAddToCartFromDetails = (customizedItem) => {
    setCartItems((prev) => {
      const existing = prev.find((item) => item.id === customizedItem.id);
      if (existing) {
        return prev.map((item) =>
          item.id === customizedItem.id
            ? { ...item, quantity: item.quantity + (customizedItem.quantity || 1) }
            : item
        );
      }
      return [...prev, customizedItem];
    });

    setOrderToast(`🎉 تمت إضافة "${customizedItem.name}" إلى سلة المشتريات بنجاح!`);
    setTimeout(() => setOrderToast(null), 3500);
  };

  const handleIncrement = (productId) => {
    setCartItems((prev) =>
      prev.map((item) =>
        item.id === productId ? { ...item, quantity: item.quantity + 1 } : item
      )
    );
  };

  const handleDecrement = (productId) => {
    setCartItems((prev) =>
      prev
        .map((item) =>
          item.id === productId ? { ...item, quantity: item.quantity - 1 } : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const handleRemoveFromCart = (productId) => {
    setCartItems((prev) => prev.filter((item) => item.id !== productId));
  };

  const handleCheckout = async () => {
    if (cartItems.length === 0) return;
    setIsCartOpen(false);
    if (tableMode) {
      try {
        const { useTable } = await import("../../../table/context/TableContext");
        // Fallback: try to use table gateway directly with current cart + tableToken
        const { tableSessionStorage } = await import("../../../table/services/tableSessionStorage");
        const { submitV1TableProposal } = await import("../../../table/services/tableGateway");
        const session = tableSessionStorage.read(String(tableNumber));
        const token = session?.tableToken || "";
        if (!token) throw new Error("جاري تجهيز الطاولة...");
        await submitV1TableProposal(cartItems, token);
        setCartItems([]);
        setOrderToast(`تم إرسال طلب طاولة ${tableNumber} للجرسون — مراجعة طلب`);
        setTimeout(() => setOrderToast(null), 4000);
      } catch (e) {
        setOrderToast(e?.response?.data?.error?.messageAr || e.message || "تعذر إرسال الطلب");
        setTimeout(() => setOrderToast(null), 4000);
      }
      return;
    }
    setIsCheckoutOpen(true);
  };

  const handleCreateOrder = async (checkoutData) => {
    if (addToOrderNumber) {
      const access = customerStorage.getOrderAccess(addToOrderNumber);
      if (!access?.orderActionToken || !access?.trackingReadToken) throw new Error("رمز تعديل الطلب غير متاح على هذا الجهاز");
      const tracking = await customerOrdersApi.tracking(addToOrderNumber, access.trackingReadToken);
      const { resolveOrderItems } = await import("../../checkout/services/orderGateway");
      const bodyItems = await resolveOrderItems(checkoutData.items);
      await customerOrdersApi.addItems(addToOrderNumber, { items: bodyItems, expectedVersion: Number(tracking.version ?? tracking.eventSequence ?? 0) || 0 }, access.orderActionToken, globalThis.crypto?.randomUUID?.() || String(Date.now()));
      setIsCheckoutOpen(false); setCartItems([]); navigate(`/customer/orders/${encodeURIComponent(addToOrderNumber)}/track`); return;
    }
    const order = await createOrder.mutateAsync(checkoutData);
    setIsCheckoutOpen(false);
    setCompletedOrder(order);
    setCartItems([]);
  };

  // Real catalog only — no Mock fallback
  const catalogAvailable = Boolean(catalog?.fromBackend);
  const bestSellerSet = bestSellerIds ?? new Set();
  const sourceProducts = (catalog?.items ?? []).map((product) => ({
    ...product,
    isBestSeller: bestSellerSet.has(String(product.id)) || Boolean(product.isBestSeller),
  }));

  // Highest real product price in the catalog — drives the slider max and the
  // default value instead of a hardcoded 1000/100.
  const maxCatalogPrice = useMemo(() => {
    const prices = sourceProducts
      .map((p) => Number(p.price))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (!prices.length) return 1000;
    return Math.ceil(Math.max(...prices));
  }, [sourceProducts]);

  // null means the user has not touched the slider yet → follow catalog max.
  const effectiveMaxPrice = maxPrice ?? maxCatalogPrice;

  const derivedCategories = buildCatalogCategories(catalog?.items ?? []);
  // Sections come from the real backend products (buildCatalogCategories) so
  // each pill id matches the product categories exactly. When the public
  // backend category names are available, use them as the authoritative labels
  // for the matching pills (no fabricated sections, no empty pills).
  const sourceCategories = useMemo(() => {
    const allPill = { id: "all", title: "كل المنتجات", englishTitle: "All", icon: "Sparkles" };
    const merged = [];
    const seen = new Set(["all"]);
    const push = (cat) => {
      if (!cat) return;
      const id = cat.id != null ? String(cat.id).trim() : "";
      if (!id || seen.has(id)) return;
      const title = cat.title || cat.categoryName || "";
      if (!title) return;
      seen.add(id);
      merged.push({ ...cat, id, title });
    };
    // Real backend sections first, then any product category the backend did
    // not list explicitly, so every section that has products gets a pill.
    (Array.isArray(catalogCategories) ? catalogCategories : []).forEach(push);
    derivedCategories.forEach(push);
    return [allPill, ...merged];
  }, [derivedCategories, catalogCategories]);

  // Filter products logic — "all" shows every product
  const filteredProducts = useMemo(() => {
    return sourceProducts.filter((product) => {
      // Category filter (skip when "all"). Match the real backend category id
      // first, while still supporting old legacy links (?category=coffee).
      if (activeCategory && activeCategory !== "all") {
        const target = String(activeCategory);
        const matches = [product.categoryId, product.category, product.categoryName, product.categoryType]
          .some((value) => value != null && String(value) === target);
        if (!matches) return false;
      }

      // Type filter
      if (selectedTypes.length > 0 && !selectedTypes.includes(product.type)) {
        return false;
      }

      // Sugar level filter
      if (selectedSugars.length > 0 && !selectedSugars.includes(product.sugarLevel)) {
        return false;
      }

      // Price filter
      if (Number(product.price) > effectiveMaxPrice) {
        return false;
      }

      // Best sellers filter
      if (onlyBestSellers && !product.isBestSeller) {
        return false;
      }

      // Search: name + category (per spec)
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const matchName = String(product.name||"").toLowerCase().includes(query);
        const matchCat = String(product.categoryName||product.category||"").toLowerCase().includes(query);
        if (!matchName && !matchCat) return false;
      }

      return true;
    });
  }, [activeCategory, selectedTypes, selectedSugars, effectiveMaxPrice, onlyBestSellers, searchQuery, sourceProducts]);

  // Cart calculations
  const totalCartCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);
  const totalCartPrice = cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0);

  // Active Category Title
  const activeCategoryObj = sourceCategories.find((c) => c.id === activeCategory);
  const activeCategoryTitle = activeCategoryObj ? activeCategoryObj.title : "القهوة";

  const handleNavigation = (destId) => {
    if (destId === "home") {
      navigate(homePath);
    } else if (destId === "menu") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (destId === "orders" || destId === "track") {
      navigate(ordersPath);
    } else if (destId === "chatbot" || destId === "bot") {
      navigate(chatbotPath);
    } else if (destId === "reviews" || destId === "rate") {
      navigate(
        tableMode ? `/table/${tableNumber}/feedback` : "/customer/feedback"
      );
    } else if (destId === "offers") {
      navigate(`${homePath}?section=offers`);
    }
  };

  return (
    <div className="menu-page-wrapper">
      {/* Toast Alert */}
      {orderToast && (
        <div className="order-toast-notification">
          <span>{orderToast}</span>
        </div>
      )}

      {/* 1. Header with Botanical Branch Art & 404 Branding */}
      <MenuHeader
        cartCount={totalCartCount}
        cartTotal={totalCartPrice}
        onOpenCart={() => setIsCartOpen(true)}
        onOpenMenu={() => setIsMenuDrawerOpen(true)}
        onOpenAiBot={() => setIsAiBotOpen(true)}
        onOpenSearch={() => setIsSearchOpen(!isSearchOpen)}
        onOpenLocationModal={() => {}}
        onConfirmOrder={handleCheckout}
        homePath={homePath}
        ordersPath={ordersPath}
      />

      {tableMode && (
        <div className="table-context-strip">أهلاً بك على طاولة رقم {tableNumber}</div>
      )}

      {/* Expandable Quick Search Input if triggered */}
      {isSearchOpen && (
        <div className="menu-search-expand-bar">
          <div className="search-expand-inner">
            <input
              type="text"
              placeholder="ابحث عن مشروب، نكهة، أو نوع قهوة (مثلاً: سبانش لاتيه، كراميل...)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="menu-search-input"
              autoFocus
            />
            {searchQuery && (
              <button
                type="button"
                className="search-clear-btn"
                onClick={() => setSearchQuery("")}
              >
                ×
              </button>
            )}
          </div>
        </div>
      )}

      {/* 2. Category Navigation Pills */}
      <MenuCategoryNav
        categories={sourceCategories}
        activeCategory={activeCategory}
        onSelectCategory={(catId) => setActiveCategory(catId)}
      />

      {!tableMode && (
        <button type="button" className="menu-ai-strip" onClick={() => navigate(chatbotPath)}>
          <span className="menu-ai-strip__icon"><Bot size={22}/></span>
          <span><strong>مش عارف تختار؟ اسأل روبوت 404</strong><small>هيساعدك تختار المشروب المناسب لمزاجك</small></span>
          <Sparkles size={19}/>
        </button>
      )}

      {/* 3. Main Content: Sidebar Filter + 3-Column Products Grid */}
      <main className="menu-main-content-layout">
        {/* Desktop Filter Sidebar */}
        <MenuFilterSidebar
          categories={sourceCategories}
          activeCategory={activeCategory}
          onSelectCategory={setActiveCategory}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          selectedTypes={selectedTypes}
          onToggleType={handleToggleType}
          selectedSugars={selectedSugars}
          onToggleSugar={handleToggleSugar}
          maxPrice={effectiveMaxPrice}
          maxPriceLimit={maxCatalogPrice}
          onChangeMaxPrice={setMaxPrice}
          onlyBestSellers={onlyBestSellers}
          onToggleBestSellers={setOnlyBestSellers}
          onResetFilters={handleResetFilters}
          totalItemsCount={filteredProducts.length}
        />

        {/* Products Grid */}
        {catalogLoading ? (
          <div className="menu-catalog-state">
            <div className="menu-loading-spinner" />
            <p>جاري تحميل القائمة...</p>
          </div>
        ) : catalogAvailable && sourceProducts.length === 0 ? (
          <div className="menu-catalog-state">
            <Coffee size={40} className="menu-catalog-state-icon" />
            <h3>القائمة فارغة حالياً</h3>
            <p>سيتم إضافة المنتجات قريباً، تفضل بالعودة بعد قليل.</p>
          </div>
        ) : (
        <MenuProductGrid
          categoryTitle={activeCategoryTitle}
          products={filteredProducts}
          cartItems={cartItems}
          favorites={favorites}
          onToggleFavorite={handleToggleFavorite}
          onAddToCart={handleAddToCart}
          onSelectProduct={(product) => setSelectedProductForDetails(product)}
          onlyBestSellers={onlyBestSellers}
          onToggleBestSellers={setOnlyBestSellers}
          onOpenMobileFilter={() => setIsMobileFilterOpen(true)}
        />
        )}
      </main>

      {/* 5. Floating Quick Cart Bar (Visible if cart has items) */}
      <MenuFloatingCartBar
        cartItems={cartItems}
        totalPrice={totalCartPrice}
        totalCount={totalCartCount}
        onOpenCart={() => setIsCartOpen(true)}
        onRemoveItem={handleRemoveFromCart}
        onConfirmOrder={handleCheckout}
        confirmLabel={tableMode ? "إرسال للجرسون" : undefined}
      />

      {/* Product Details Customization Modal */}
      <ProductDetailsModal
        isOpen={!!selectedProductForDetails}
        product={selectedProductForDetails}
        onClose={() => setSelectedProductForDetails(null)}
        onAddToCart={handleAddToCartFromDetails}
        onOpenCart={() => {
          setSelectedProductForDetails(null);
          setIsCartOpen(true);
        }}
        onOpenAiBot={() => {
          setSelectedProductForDetails(null);
          navigate(chatbotPath);
        }}
        cartCount={totalCartCount}
      />

      {!tableMode && (
        <>
          <OrderCheckoutModal
            isOpen={isCheckoutOpen}
            items={cartItems}
            onClose={() => setIsCheckoutOpen(false)}
            onSubmit={handleCreateOrder}
            addToExistingOrder={Boolean(addToOrderNumber)}
          />
          <OrderSuccessModal
            order={completedOrder}
            onClose={() => setCompletedOrder(null)}
            onTrack={(order) => {
              const code = order.orderNumber || order.publicCode || order.id;
              const token = order.trackingToken ? `?token=${encodeURIComponent(order.trackingToken)}` : "";
              navigate(`/customer/orders/${code}/track${token}`);
            }}
          />
        </>
      )}

      {/* Mobile Filter Drawer Modal */}
      {isMobileFilterOpen && (
        <div
          className="mobile-filter-drawer-backdrop"
          onClick={() => setIsMobileFilterOpen(false)}
        >
          <div
            className="mobile-filter-drawer-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <MenuFilterSidebar
              categories={sourceCategories}
              activeCategory={activeCategory}
              onSelectCategory={setActiveCategory}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              selectedTypes={selectedTypes}
              onToggleType={handleToggleType}
              selectedSugars={selectedSugars}
              onToggleSugar={handleToggleSugar}
              maxPrice={effectiveMaxPrice}
              maxPriceLimit={maxCatalogPrice}
              onChangeMaxPrice={setMaxPrice}
              onlyBestSellers={onlyBestSellers}
              onToggleBestSellers={setOnlyBestSellers}
              onResetFilters={handleResetFilters}
              totalItemsCount={filteredProducts.length}
              isMobileDrawer={true}
              onCloseMobileDrawer={() => setIsMobileFilterOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Customer Shared Modals */}
      <CartDrawer
        isOpen={isCartOpen}
        onClose={() => setIsCartOpen(false)}
        cartItems={cartItems}
        onUpdateQuantity={(id, qty) => {
          if (qty <= 0) handleRemoveFromCart(id);
          else {
            setCartItems((prev) =>
              prev.map((it) => (it.id === id ? { ...it, quantity: qty } : it))
            );
          }
        }}
        onRemoveItem={handleRemoveFromCart}
        onClearCart={() => {
          setCartItems([]);
          try {
            localStorage.removeItem(tableMode ? `404_table_cart_${tableNumber}` : "404_customer_cart_v1");
          } catch {}
        }}
        onCheckout={handleCheckout}
        checkoutLabel={tableMode ? "استدعاء الجرسون لأخذ الطلب" : "إتمام الطلب"}
        onEditItem={(item) => { setIsCartOpen(false); navigate(`${menuPath}/product/${item.productId || item.id}`); }}
      />

      <CustomerNavDrawer
        isOpen={isMenuDrawerOpen}
        onClose={() => setIsMenuDrawerOpen(false)}
        onNavigate={handleNavigation}
      />

      <AiBotModal
        isOpen={isAiBotOpen}
        onClose={() => setIsAiBotOpen(false)}
      />

      <NotificationsModal
        isOpen={isNotificationsOpen}
        onClose={() => setIsNotificationsOpen(false)}
        notifications={[
          {
            id: "n1",
            title: "🎉 تم تفعيل كود خصم 20%",
            desc: "استخدم كود 404COLD للحصول على خصم 20% على المشروبات الباردة!",
            time: "منذ 10 دقائق",
            unread: true,
          },
        ]}
        onMarkAllAsRead={() => {}}
      />

      <TrackOrdersModal
        isOpen={isTrackOrdersOpen}
        onClose={() => setIsTrackOrdersOpen(false)}
        orders={[
          {
            id: "#404-9821",
            items: "2x سبانش لاتيه، 1x كراميل ماكياتو",
            total: "200 ج.م",
            status: "جاري التجهيز",
            statusStep: 2,
            time: "منذ 5 دقائق",
            type: "استلام من الفرع",
          },
        ]}
      />

      {/* Footer */}
      <CustomerFooter
        onOpenTrackOrders={() => setIsTrackOrdersOpen(true)}
        onOpenRateModal={() =>
          navigate(tableMode ? `/table/${tableNumber}/feedback` : "/customer/feedback")
        }
        onOpenLocationModal={() => {}}
      />
    </div>
  );
}
