import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Layers, Package, PlusCircle, X } from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import AddMaterialForm from "../components/AddMaterialForm";
import MaterialsTable from "../components/MaterialsTable";
import WithdrawnMaterialsTable from "../components/WithdrawnMaterialsTable";
import CompositeMaterialModal from "../components/CompositeMaterialModal";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import { useMaterialsScreen } from "../hooks/inventory.queries";
import "./InventoryPage.css";

const INVENTORY_TABS = [
  { id: "raw", label: "المواد الخام" },
  { id: "withdrawn", label: "المواد المسحوبة" }
];

function InventoryPage() {
  const [activeTab, setActiveTab] = useState("raw");
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isCompositeModalOpen, setIsCompositeModalOpen] = useState(false);
  const queryClient = useQueryClient();

  const materialsScreenQuery = useMaterialsScreen({ page: 1, limit: 100 });
  const rawMaterials = materialsScreenQuery.data?.materials || [];

  useRealtimeRoom({
    scope: "inventory:list",
    rooms: ["admin:inventory", "admin:orders"],
    enabled: true,
    onEvent: (event) => {
      const invEvents = [
        "material.created",
        "material.updated",
        "material.archived",
        "material.deleted",
        "material.prepared",
        "batch.created",
        "batch.expiryUpdated",
        "batch.prioritiesUpdated",
        "inventory.stockChanged"
      ];
      const orderEvents = ["order.created", "order.cancelled", "order.completed"];

      if (invEvents.includes(event?.type) || orderEvents.includes(event?.type)) {
        queryClient.invalidateQueries({ queryKey: ["raw-materials"] });
        queryClient.invalidateQueries({ queryKey: ["withdrawals"] });
        queryClient.invalidateQueries({ queryKey: ["warnings"] });
      }
    }
  });

  // INV-U14: Keyboard Hotkeys Listener
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        setIsAddModalOpen(false);
        setIsCompositeModalOpen(false);
        return;
      }
      if ((e.altKey && (e.key === "n" || e.key === "N")) || e.key === "F2") {
        e.preventDefault();
        setIsAddModalOpen(true);
      } else if (e.altKey && (e.key === "c" || e.key === "C")) {
        e.preventDefault();
        setIsCompositeModalOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <div className="inventory-page" style={{ borderRadius: 0 }}>
      <PageHeader
        title="المخزون - المواد الخام"
        breadcrumbs={[
          "الرئيسية",
          "المخزون",
          activeTab === "raw" ? "المواد الخام" : "المواد المسحوبة"
        ]}
        icon={Package}
        tabs={INVENTORY_TABS}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />

      <div className="inventory-container" style={{ borderRadius: 0 }}>
        {activeTab === "raw" ? (
          <>
            {/* INV-U02: Top Action Cluster replacing permanent form */}
            <div className="inventory-actions-cluster">
              <button
                type="button"
                className="btn-open-add-material"
                onClick={() => setIsAddModalOpen(true)}
              >
                <PlusCircle size={16} />
                <span>إضافة مادة خام جديدة (F2)</span>
              </button>

              <button
                type="button"
                className="btn-open-composite-material"
                onClick={() => setIsCompositeModalOpen(true)}
              >
                <Layers size={16} />
                <span>تحضير مادة خام مركبة (Alt+C)</span>
              </button>
            </div>

            <MaterialsTable />

            {/* Modal: Add Material */}
            {isAddModalOpen && (
              <div
                className="inventory-modal-backdrop"
                role="dialog"
                aria-modal="true"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setIsAddModalOpen(false);
                }}
              >
                <div className="inventory-modal-card">
                  <header className="inventory-modal-header">
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <Package size={18} />
                      <h3>تعريف مادة خام جديدة</h3>
                    </div>
                    <button
                      type="button"
                      className="modal-close-btn"
                      onClick={() => setIsAddModalOpen(false)}
                      aria-label="إغلاق"
                    >
                      <X size={18} />
                    </button>
                  </header>
                  <div className="inventory-modal-body">
                    <AddMaterialForm
                      onSaved={() => {
                        setIsAddModalOpen(false);
                        queryClient.invalidateQueries({ queryKey: ["raw-materials"] });
                      }}
                      onCancel={() => setIsAddModalOpen(false)}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Modal: Composite Material Prep */}
            {isCompositeModalOpen && (
              <CompositeMaterialModal
                isOpen={isCompositeModalOpen}
                onClose={() => setIsCompositeModalOpen(false)}
                rawMaterials={rawMaterials}
                onCreated={() => {
                  queryClient.invalidateQueries({ queryKey: ["raw-materials"] });
                }}
              />
            )}
          </>
        ) : (
          <WithdrawnMaterialsTable />
        )}
      </div>
    </div>
  );
}

export default InventoryPage;
