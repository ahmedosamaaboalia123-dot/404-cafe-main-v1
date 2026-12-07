import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { useAuthStore } from "@/store/authStore";
import { can } from "@/modules/auth/permissions/permission";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import { queryKeys } from "@/api/queryKeys";
import ProductsTable from "../components/ProductsTable";
import ProductWizard from "../components/ProductWizard";
import CategoryManager from "../components/CategoryManager";
import CentralAddonsManager from "../components/CentralAddonsManager";
import ProductDetails from "../components/ProductDetails";
import "./ProductsPage.css";

export default function ProductsPage() {
  const permissions = useAuthStore((state) => state.permissions);
  const canManage = can(permissions, "products.manage");
  const [searchParams, setSearchParams] = useSearchParams();

  // PRD-U04: SearchParams deep linking for tabs and selected product
  const tabFromUrl = searchParams.get("tab") || "list";
  const selectedFromUrl = searchParams.get("selectedId") || null;

  const [tab, setTabState] = useState(tabFromUrl);
  const [selectedId, setSelectedIdState] = useState(selectedFromUrl);
  const queryClient = useQueryClient();

  const setTab = (newTab) => {
    setTabState(newTab);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", newTab);
      next.delete("selectedId");
      return next;
    });
  };

  const openDetails = (id) => {
    const strId = String(id);
    setSelectedIdState(strId);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("selectedId", strId);
      return next;
    });
  };

  const closeDetails = () => {
    setSelectedIdState(null);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("selectedId");
      return next;
    });
  };

  useRealtimeRoom({
    scope: "products:list",
    rooms: ["admin:products"],
    enabled: true,
    onEvent: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.products.all });
    },
  });

  // PRD-U10: Dedicated Central Addons tab alongside list, create, and categories
  const tabs = [
    { id: "list", label: "قائمة المنتجات" },
    ...(canManage ? [{ id: "create", label: "إضافة منتج" }] : []),
    { id: "categories", label: canManage ? "إضافة قسم والأقسام" : "الأقسام" },
    { id: "addons", label: "الإضافات المركزية" },
  ];

  const currentTab = searchParams.get("tab") || tab;
  const currentSelectedId = searchParams.get("selectedId") || selectedId;
  const activeTab = tabs.some((item) => item.id === currentTab) ? currentTab : "list";

  return (
    <div className="products-page">
      <PageHeader
        title="المنتجات"
        breadcrumbs={["الإدارة", "المنتجات"]}
        tabs={currentSelectedId ? [] : tabs}
        activeTab={activeTab}
        onTabChange={setTab}
      />
      <div className="products-page-container">
        {currentSelectedId ? (
          <ProductDetails productId={currentSelectedId} onBack={closeDetails} />
        ) : activeTab === "create" && canManage ? (
          <ProductWizard
            onFinished={(id) => {
              const strId = String(id);
              setTabState("list");
              setSelectedIdState(strId);
              setSearchParams((prev) => {
                const next = new URLSearchParams(prev);
                next.set("tab", "list");
                next.set("selectedId", strId);
                return next;
              });
            }}
          />
        ) : activeTab === "categories" ? (
          <CategoryManager />
        ) : activeTab === "addons" ? (
          <CentralAddonsManager />
        ) : (
          <ProductsTable onOpen={openDetails} onOpenCreate={canManage ? () => setTab("create") : undefined} />
        )}
      </div>
    </div>
  );
}
