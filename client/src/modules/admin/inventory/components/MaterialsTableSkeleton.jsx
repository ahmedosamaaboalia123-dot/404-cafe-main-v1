import React from "react";

export default function MaterialsTableSkeleton({ rowsCount = 10 }) {
  const rows = Array.from({ length: rowsCount }, (_, i) => i);

  return (
    <div className="table-responsive" style={{ borderRadius: 0, border: "1px solid #e5e7eb" }}>
      <table className="custom-materials-table" style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ height: "38px", background: "#f8fafc" }}>
            <th style={{ width: "40px" }}>م</th>
            <th>المادة</th>
            <th>الوحدة الكبيرة</th>
            <th>المخزون الكلي</th>
            <th>آخر سعر شراء</th>
            <th>المورد</th>
            <th>أقرب صلاحية</th>
            <th>حالة المخزون</th>
            <th style={{ width: "120px" }}>الإجراءات</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row} style={{ height: "38px" }}>
              <td>
                <div className="skeleton-bar" style={{ width: "20px", height: "14px", margin: "auto", background: "#f1f5f9" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "110px", height: "14px", background: "#f1f5f9" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "60px", height: "14px", background: "#f1f5f9" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "85px", height: "14px", background: "#f1f5f9" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "70px", height: "14px", background: "#f1f5f9" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "95px", height: "14px", background: "#f1f5f9" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "80px", height: "14px", background: "#f1f5f9" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "65px", height: "18px", background: "#f1f5f9" }} />
              </td>
              <td>
                <div style={{ display: "flex", gap: "6px", justifyContent: "center" }}>
                  <div className="skeleton-bar" style={{ width: "28px", height: "28px", background: "#f1f5f9" }} />
                  <div className="skeleton-bar" style={{ width: "28px", height: "28px", background: "#f1f5f9" }} />
                  <div className="skeleton-bar" style={{ width: "28px", height: "28px", background: "#f1f5f9" }} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
