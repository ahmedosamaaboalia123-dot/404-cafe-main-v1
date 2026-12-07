import { useState, useEffect } from "react";
import { ArrowRight } from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { can } from "@/modules/auth/permissions/permission";
import { isConflict } from "@/api/apiError";
import { AsyncState, ConflictDialog, ConfirmAction } from "@/shared/components";
import { useProductsScreen, useProductDetails } from "../hooks/product.queries";
import { useDeleteProduct } from "../hooks/product.mutations";
import { ProductThumb } from "./MediaPicker";
import ProductBasicEditor from "./ProductBasicEditor";
import ProductTypesSection from "./ProductTypesSection";
import SizesSection from "./SizesSection";
import ProductAddonsSection from "./ProductAddonsSection";
import "./ProductDetails.css";

export default function ProductDetails({ productId, onBack }) {
  const permissions = useAuthStore((state) => state.permissions);
  const canManage = can(permissions, "products.manage");
  const query = useProductDetails(productId);
  const categoriesQuery = useProductsScreen({ page: 1, limit: 10 });
  const deleteProduct = useDeleteProduct(productId);
  // PRD-U08: Defensive Dirty Modal State
  const [isEditorDirty, setIsEditorDirty] = useState(false);
  const [showDirtyModal, setShowDirtyModal] = useState(false);

  useEffect(() => {
    if (!isEditorDirty) return;
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isEditorDirty]);

  const handleBack = () => {
    if (isEditorDirty) {
      setShowDirtyModal(true);
    } else {
      onBack?.();
    }
  };

  const data = query.data;
  const product = data?.product;
  const types = data?.types || [];
  const sizes = data?.sizes || [];
  const recipeBySize = data?.recipeBySize || {};
  const costBySize = data?.costBySize || {};
  const addons = data?.addons || [];
  const categories = categoriesQuery.data?.filters?.categories || [];

  const commitDeleteProduct = () =>
    new Promise((resolve, reject) => {
      deleteProduct.resetAttempt();
      deleteProduct.mutate(
        {},
        {
          onSuccess: () => {
            onBack?.();
            resolve();
          },
          onError: () => reject(),
        }
      );
    });
  const productDeleteConflict = deleteProduct.isError && isConflict(deleteProduct.error);

  return (
    <div className="product-details">
      <button type="button" className="details-back" onClick={handleBack}>
        <ArrowRight size={16} />
        رجوع للقائمة
      </button>
      <AsyncState
        loading={query.isLoading}
        error={query.error}
        onRetry={query.refetch}
        empty={!query.isLoading && !product}
        emptyText="تعذر تحميل المنتج"
      >
        {product && (
          <>
            <section className="details-card">
              <header className="details-head">
                <ProductThumb imageId={product.imageId} url={product.imageUrl} />
                <div>
                  <h2>{product.name}</h2>
                  <small className="tabular-nums">
                    الإصدار: {product.version} — {product.statusLabel} —{" "}
                    {product.isVisibleInMenu ? "في المنيو" : "مخفي"} — {product.archetypeLabel}
                  </small>
                </div>
                {canManage && (
                  <ConfirmAction
                    title="حذف المنتج"
                    message="سيتم نقل المنتج وأنواعه وأحجامه وإضافاته للأرشفة (الحذف الناعم) مع الحفاظ على سجلات المبيعات السابقة."
                    confirmLabel="حذف"
                    cancelLabel="إلغاء"
                    danger
                    pending={deleteProduct.isPending}
                    onConfirm={commitDeleteProduct}
                  >
                    حذف المنتج
                  </ConfirmAction>
                )}
              </header>
              <ProductBasicEditor
                key={String(product.id) + String(product.version)}
                product={product}
                categories={categories}
                canManage={canManage}
                onReload={query.refetch}
                onDirtyChange={setIsEditorDirty}
              />
            </section>

            <ProductTypesSection
              productId={String(product.id)}
              types={types}
              sizes={sizes}
              canManage={canManage}
              onReload={query.refetch}
            />

            <section className="details-card">
              <h2>الأحجام والوصفات</h2>
              <SizesSection
                productId={String(product.id)}
                types={types}
                sizes={sizes}
                recipeBySize={recipeBySize}
                costBySize={costBySize}
                canManage={canManage}
                onReload={query.refetch}
              />
            </section>

            <ProductAddonsSection
              productId={String(product.id)}
              addons={addons}
              canManage={canManage}
              onReload={query.refetch}
            />
          </>
        )}
      </AsyncState>
      <ConflictDialog
        open={productDeleteConflict}
        onClose={deleteProduct.resetAttempt}
        onReload={async () => {
          deleteProduct.resetAttempt();
          await query.refetch();
        }}
        pending={false}
      />

      {/* PRD-U08: Fiori Defensive Unsaved Changes Modal */}
      {showDirtyModal && (
        <div className="confirm-backdrop" role="presentation">
          <section className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="dirty-modal-title">
            <h2 id="dirty-modal-title" style={{ display: "flex", alignItems: "center", gap: 8, color: "#d97706" }}>
              <span>⚠️</span>
              تعديلات غير محفوظة
            </h2>
            <p>لديك تعديلات غير محفوظة في بيانات المنتج. إذا تابعت الخروج، سيتم فقد هذه التعديلات نهائيًا.</p>
            <div className="confirm-dialog-actions">
              <button type="button" className="is-cancel" onClick={() => setShowDirtyModal(false)}>
                البقاء ومتابعة التعديل
              </button>
              <button
                type="button"
                className="is-primary"
                style={{ background: "#dc2626", borderColor: "#dc2626", color: "#fff" }}
                onClick={() => {
                  setShowDirtyModal(false);
                  setIsEditorDirty(false);
                  onBack?.();
                }}
              >
                تجاهل التعديلات والمغادرة
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
