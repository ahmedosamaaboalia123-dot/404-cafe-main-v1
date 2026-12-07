import { Truck } from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import SuppliersTable from "../components/SuppliersTable";

function SuppliersPage() {
  return (
    <div className="suppliers-page">
      <PageHeader
        title="الموردين"
        breadcrumbs={["الرئيسية", "الموردين"]}
        icon={Truck}
      />
      <div style={{ padding: "16px 20px" }}>
        <SuppliersTable />
      </div>
    </div>
  );
}

export default SuppliersPage;
