import React, { useState } from "react";
import { ChevronDown, ChevronUp, Download, History, ShieldAlert } from "lucide-react";

const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("ar-EG");
};

function exportToCsv(events, employeeName = "employee") {
  if (!Array.isArray(events) || events.length === 0) return;

  const headers = ["رقم الحدث", "التوقيت", "نوع الحدث", "الإجراء", "المنفّذ", "النتيجة", "السبب", "التفاصيل والتغييرات"];
  const rows = events.map((ev) => {
    const eventNo = ev.eventNo ?? ev.id ?? "—";
    const time = ev.occurredAt ? new Date(ev.occurredAt).toISOString() : "—";
    const eventType = ev.eventType || "—";
    const action = ev.action || "—";
    const actor = ev.actor?.name || ev.actor?.id || "—";
    const result = ev.result || "—";
    const reason = ev.reason || "—";
    const changes = ev.changesSafe ? JSON.stringify(ev.changesSafe).replace(/"/g, '""') : "—";

    return [
      `"${eventNo}"`,
      `"${time}"`,
      `"${eventType}"`,
      `"${action}"`,
      `"${actor}"`,
      `"${result}"`,
      `"${reason}"`,
      `"${changes}"`
    ].join(",");
  });

  const csvContent = "\uFEFF" + [headers.join(","), ...rows].join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", `audit-trail-${employeeName}-${new Date().toISOString().slice(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function AuditDiffViewer({ events = [], employeeName = "employee" }) {
  const [expandedEvents, setExpandedEvents] = useState({});

  const toggleExpand = (id) => {
    setExpandedEvents((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const items = Array.isArray(events) ? events : [];

  return (
    <div className="audit-diff-viewer" style={{ borderRadius: "0px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: "8px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <History size={16} />
          <span style={{ fontSize: "13px", fontWeight: "bold" }}>الخط الزمني وسجل التدقيق الجنائي ({items.length})</span>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => exportToCsv(items, employeeName)}
            className="btn-export-csv"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "4px 10px",
              fontSize: "11.5px",
              fontWeight: "600",
              borderRadius: "0px",
              background: "#fdf8f4",
              border: "1px solid #d8c8b8",
              color: "#4b2f22",
              cursor: "pointer"
            }}
            title="تصدير السجل التدقيقي بتنسيق CSV متوافق مع Excel"
          >
            <Download size={13} />
            تصدير سجل التدقيق CSV
          </button>
        )}
      </div>

      <div className="employee-table-scroll" style={{ borderRadius: "0px" }}>
        <table>
          <thead>
            <tr>
              <th style={{ width: "35px" }}></th>
              <th>الرقم</th>
              <th>الحدث</th>
              <th>الإجراء</th>
              <th>المنفّذ</th>
              <th>الوقت</th>
              <th>النتيجة</th>
            </tr>
          </thead>
          <tbody>
            {items.map((ev, idx) => {
              const eventKey = String(ev.eventNo || ev.id || idx);
              const isExpanded = Boolean(expandedEvents[eventKey]);
              const hasChanges = ev.changesSafe && Object.keys(ev.changesSafe).length > 0;
              const hasDetails = hasChanges || ev.reason || ev.errorSafe || ev.correlationId;

              return (
                <React.Fragment key={eventKey}>
                  <tr
                    onClick={() => hasDetails && toggleExpand(eventKey)}
                    style={{
                      cursor: hasDetails ? "pointer" : "default",
                      background: isExpanded ? "#faf6f0" : undefined
                    }}
                  >
                    <td style={{ textAlign: "center", padding: "4px" }}>
                      {hasDetails ? (
                        isExpanded ? <ChevronUp size={14} color="#785c4a" /> : <ChevronDown size={14} color="#785c4a" />
                      ) : (
                        <span style={{ color: "#d1c7be" }}>—</span>
                      )}
                    </td>
                    <td className="tabular-num" style={{ fontFamily: "monospace", fontSize: "11px", color: "#685448" }}>
                      #{ev.eventNo ?? (idx + 1)}
                    </td>
                    <td style={{ fontWeight: 600 }}>{ev.eventType || "—"}</td>
                    <td>{ev.action || "—"}</td>
                    <td>{ev.actor?.name || ev.actor?.id || "النظام"}</td>
                    <td className="tabular-num" style={{ fontSize: "11px" }}>{formatDateTime(ev.occurredAt)}</td>
                    <td>
                      <span
                        className={`employee-status ${ev.result === "SUCCESS" ? "employee-status--active" : "employee-status--inactive"}`}
                        style={{ fontSize: "10px", padding: "1px 6px" }}
                      >
                        {ev.result || "SUCCESS"}
                      </span>
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr className="audit-diff-expanded-row" style={{ background: "#fbf8f5" }}>
                      <td colSpan={7} style={{ padding: "10px 14px", borderBottom: "2px solid #e0d4c8" }}>
                        <div style={{ display: "grid", gap: "8px", fontSize: "12px" }}>
                          {ev.reason && (
                            <div>
                              <strong style={{ color: "#5a4335" }}>السبب / الملاحظة: </strong>
                              <span>{ev.reason}</span>
                            </div>
                          )}
                          {ev.correlationId && (
                            <div style={{ fontFamily: "monospace", fontSize: "11px", color: "#785c4a" }}>
                              <strong>معرّف التتبع (Correlation ID): </strong>
                              <code>{ev.correlationId}</code>
                            </div>
                          )}
                          {hasChanges && (
                            <div>
                              <div style={{ fontWeight: "bold", marginBottom: "4px", color: "#4b2f22" }}>
                                الفروق والتغييرات الجنائية (Field-Level Diffs):
                              </div>
                              <div
                                style={{
                                  display: "grid",
                                  gap: "4px",
                                  background: "#fff",
                                  border: "1px solid #ebd9cb",
                                  padding: "8px 10px",
                                  borderRadius: "0px"
                                }}
                              >
                                {Object.entries(ev.changesSafe).map(([field, delta]) => (
                                  <div
                                    key={field}
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: "8px",
                                      fontFamily: "monospace",
                                      fontSize: "11.5px",
                                      padding: "2px 0"
                                    }}
                                  >
                                    <span style={{ fontWeight: "bold", minWidth: "120px", color: "#3e271a" }}>{field}:</span>
                                    <span
                                      style={{
                                        textDecoration: "line-through",
                                        color: "#b91c1c",
                                        background: "#fee2e2",
                                        padding: "1px 4px"
                                      }}
                                    >
                                      {delta?.before !== null && delta?.before !== undefined ? String(delta.before) : "null"}
                                    </span>
                                    <span style={{ color: "#6b7280" }}>→</span>
                                    <span
                                      style={{
                                        color: "#15803d",
                                        background: "#dcfce7",
                                        padding: "1px 4px",
                                        fontWeight: "600"
                                      }}
                                    >
                                      {delta?.after !== null && delta?.after !== undefined ? String(delta.after) : "null"}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                          {ev.errorSafe && (
                            <div style={{ color: "#b91c1c", background: "#fef2f2", padding: "6px 8px", border: "1px solid #fecaca" }}>
                              <strong>خطأ: </strong>
                              <code>{JSON.stringify(ev.errorSafe)}</code>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {items.length === 0 && <p className="employee-empty">لا يوجد نشاط مسجل</p>}
    </div>
  );
}
