import { useState } from "react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { ConfirmAction, DateTime, ServerPagination } from "@/shared/components";
import { useCancellationRequests } from "../hooks/order.queries";
import { useApproveCancellation, useRejectCancellation } from "../hooks/order.mutations";
import "../styles/OrderHistoryPage.css";

const err = (e) => e?.response?.data?.error?.messageAr || e?.message || "تعذر تنفيذ القرار";

const CANCEL_STATUS_AR = {
  PENDING: "قيد المراجعة",
  EXECUTED: "تم التنفيذ والإلغاء",
  REJECTED: "مرفوض"
};

export default function CancellationRequestsPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("PENDING");
  const [error, setError] = useState("");
  const q = useCancellationRequests({ page, limit: 10, ...(status ? { status } : {}) });
  const approve = useApproveCancellation();
  const reject = useRejectCancellation();

  const decide = async (row, accepted, reason) => {
    setError("");
    try {
      if (accepted) {
        await approve.mutateAsync({ id: row.id, body: { expectedVersion: row.version } });
      } else {
        await reject.mutateAsync({ id: row.id, body: { reason, expectedVersion: row.version } });
      }
    } catch (e) {
      setError(err(e));
    }
  };

  return (
    <div className="history-page" dir="rtl">
      <PageHeader title="طلبات إلغاء الأوردرات" breadcrumbs={["الطلبات", "الإلغاءات"]} />
      <div style={{ marginBottom: "12px" }}>
        <select
          aria-label="تصفية حالة طلب الإلغاء"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">الكل</option>
          <option value="PENDING">قيد المراجعة</option>
          <option value="EXECUTED">نُفذ</option>
          <option value="REJECTED">مرفوض</option>
        </select>
      </div>
      {error && <p role="alert" style={{ color: "var(--danger)" }}>{error}</p>}
      <div className="history-table-wrapper">
        <table className="history-table">
          <thead>
            <tr>
              <th>الطلب</th>
              <th>السبب</th>
              <th>الحالة</th>
              <th>التاريخ</th>
              <th>القرار</th>
            </tr>
          </thead>
          <tbody>
            {(q.data?.items || []).map((r) => (
              <tr key={r.id}>
                <td>
                  <strong style={{ fontFamily: "monospace" }}>{r.orderNumber || r.orderId}</strong>
                </td>
                <td>{r.reason}</td>
                <td>{CANCEL_STATUS_AR[r.status] || r.status}</td>
                <td>
                  <DateTime value={r.requestedAt} />
                </td>
                <td>
                  {r.status === "PENDING" && (
                    <div style={{ display: "flex", gap: "8px" }}>
                      <ConfirmAction
                        title="قبول الإلغاء"
                        message="سيتم إرجاع المخزون واسترجاع أي نقدية محصّلة تلقائياً."
                        pending={approve.isPending}
                        onConfirm={() => decide(r, true)}
                      >
                        <span>قبول</span>
                      </ConfirmAction>
                      <ConfirmAction
                        title="رفض الإلغاء"
                        requireReason
                        pending={reject.isPending}
                        danger
                        onConfirm={(reason) => decide(r, false, reason)}
                      >
                        <span>رفض</span>
                      </ConfirmAction>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!q.isLoading && !q.data?.items?.length && (
        <p style={{ textAlign: "center", padding: "24px", color: "var(--text-secondary)" }}>
          لا توجد طلبات إلغاء مطابقة.
        </p>
      )}
      <ServerPagination
        meta={q.data?.meta}
        onPageChange={setPage}
        disabled={q.isFetching}
        label="طلب إلغاء"
      />
    </div>
  );
}
