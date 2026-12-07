import SizeAdderForm from "./SizeAdderForm";
import SizesTable from "./SizesTable";
import "./SizesSection.css";

export default function SizesSection({ productId, types, sizes, recipeBySize, costBySize, canManage, onReload }) {
  return (
    <div className="sizes-section">
      <SizeAdderForm productId={productId} types={types} canManage={canManage} onReload={onReload} />
      {types.length === 0 && sizes.length === 0 && (
        <div className="details-hint" role="note">
          <strong>دليل الإعداد السريع:</strong> يمكنك إضافة حجم مسعر مباشرة أدناه (سيتم إنشاء نوع موحد تلقائياً)، أو اختيار خامات الوصفة مباشرة من المخزن لحساب التكلفة والهامش.
        </div>
      )}
      <SizesTable
        productId={productId}
        types={types}
        sizes={sizes}
        recipeBySize={recipeBySize}
        costBySize={costBySize}
        canManage={canManage}
        onReload={onReload}
      />
    </div>
  );
}