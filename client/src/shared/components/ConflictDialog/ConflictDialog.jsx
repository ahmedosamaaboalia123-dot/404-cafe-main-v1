import { createPortal } from "react-dom";
import "../ConfirmAction/ConfirmAction.css";

export default function ConflictDialog({
  open,
  message = "تم تعديل هذا السجل من مستخدم آخر. حمّل أحدث نسخة قبل المتابعة لمنع الكتابة فوق التعديلات.",
  onReload,
  onClose,
  pending = false,
  diff = null,
  clientData = null,
  serverData = null,
  diffFields = []
}) {
  if (!open) return null;

  // PRD-U17: Optimistic Concurrency 3-Way Diff Table
  const resolvedDiffs = Array.isArray(diff)
    ? diff
    : diffFields.length > 0 && clientData && serverData
      ? diffFields
          .map((field) => ({
            label: typeof field === "string" ? field : field.label,
            key: typeof field === "string" ? field : field.key,
            clientVal: clientData[typeof field === "string" ? field : field.key],
            serverVal: serverData[typeof field === "string" ? field : field.key]
          }))
          .filter((row) => String(row.clientVal ?? "") !== String(row.serverVal ?? ""))
      : [];

  const content = (
    <div className="confirm-backdrop" role="presentation">
      <section
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="conflict-dialog-title"
        style={{ maxWidth: resolvedDiffs.length > 0 ? 560 : 420 }}
      >
        <h2 id="conflict-dialog-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ color: "#d97706" }}>⚠️</span>
          تعارض في البيانات المتزامنة (409)
        </h2>
        <p>{message}</p>

        {resolvedDiffs.length > 0 && (
          <div
            className="conflict-diff-table-container"
            style={{
              margin: "12px 0",
              border: "1px solid var(--border-color, #e2e8f0)",
              borderRadius: 0,
              overflowX: "auto"
            }}
          >
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: "0.85rem",
                textAlign: "right"
              }}
            >
              <thead>
                <tr style={{ background: "var(--bg-muted, #f8fafc)", borderBottom: "1px solid #e2e8f0" }}>
                  <th style={{ padding: "6px 10px" }}>الحقل</th>
                  <th style={{ padding: "6px 10px", color: "#dc2626" }}>مسودتك المحلية</th>
                  <th style={{ padding: "6px 10px", color: "#16a34a" }}>البيانات بالسيرفر</th>
                </tr>
              </thead>
              <tbody>
                {resolvedDiffs.map((row, idx) => (
                  <tr key={idx} style={{ borderBottom: "1px solid #f1f5f9" }}>
                    <td style={{ padding: "6px 10px", fontWeight: 600 }}>{row.label || row.key}</td>
                    <td style={{ padding: "6px 10px", color: "#dc2626" }} className="tabular-nums">
                      {String(row.clientVal ?? "—")}
                    </td>
                    <td style={{ padding: "6px 10px", color: "#16a34a" }} className="tabular-nums">
                      {String(row.serverVal ?? "—")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="confirm-dialog-actions">
          <button type="button" className="is-primary" onClick={onReload} disabled={pending}>
            {pending ? "جاري التحميل..." : "تحميل أحدث نسخة"}
          </button>
          <button type="button" className="is-cancel" onClick={onClose} disabled={pending}>
            إغلاق
          </button>
        </div>
      </section>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}
