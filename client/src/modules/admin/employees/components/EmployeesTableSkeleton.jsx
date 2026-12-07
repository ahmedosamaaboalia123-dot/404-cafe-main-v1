import React from "react";

export default function EmployeesTableSkeleton({ rowsCount = 6 }) {
  const rows = Array.from({ length: rowsCount }, (_, i) => i);

  return (
    <div className="employee-table-scroll employee-table-skeleton" style={{ borderRadius: "0px" }}>
      <table>
        <thead>
          <tr>
            <th>الكود</th>
            <th>الاسم</th>
            <th>الهاتف</th>
            <th>المنصب</th>
            <th>الدور</th>
            <th>الأجر</th>
            <th>الحالة</th>
            <th>آخر دخول</th>
            <th style={{ width: "170px", minWidth: "170px" }}>الإجراء</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row} style={{ height: "38px" }}>
              <td>
                <div className="skeleton-bar" style={{ width: "65px", height: "14px" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "110px", height: "14px" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "85px", height: "14px" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "90px", height: "14px" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "80px", height: "14px" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "70px", height: "14px" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "55px", height: "18px" }} />
              </td>
              <td>
                <div className="skeleton-bar" style={{ width: "95px", height: "14px" }} />
              </td>
              <td style={{ width: "170px", minWidth: "170px" }}>
                <div style={{ display: "flex", gap: "6px" }}>
                  <div className="skeleton-bar" style={{ width: "45px", height: "24px" }} />
                  <div className="skeleton-bar" style={{ width: "45px", height: "24px" }} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
