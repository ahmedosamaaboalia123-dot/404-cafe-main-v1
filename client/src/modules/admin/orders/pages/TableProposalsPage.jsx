import { useState, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, ArrowUpDown, Filter } from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import { ConfirmAction, Money, ServerPagination } from "@/shared/components";
import { readPageMeta } from "@/api/pagination";
import { tableExperienceApi } from "../api/tableExperience.api";
import "../styles/OrderHistoryPage.css";

const errorText = (e) => e?.response?.data?.error?.messageAr || e?.message || "تعذر تنفيذ العملية";

export default function TableProposalsPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("WAITING_WAITER");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("proposalNumber"); // proposalNumber | tableNumber | subtotal
  const [sortDir, setSortDir] = useState("desc"); // asc | desc
  const [error, setError] = useState("");
  const client = useQueryClient();

  const query = useQuery({
    queryKey: ["table-proposals", status, page],
    queryFn: () => tableExperienceApi.proposals({ status, page, limit: 10 }),
    placeholderData: (x) => x
  });

  const command = useMutation({
    mutationFn: async ({ row, action, note }) => {
      // TBL-C21: Fresh idempotency key per call to prevent key leak and cross-action reuse upon failure
      const idempotencyKey = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      if (action === "start") return tableExperienceApi.startReview(row.id, { expectedVersion: row.version }, idempotencyKey);
      if (action === "reject") return tableExperienceApi.reject(row.id, { expectedVersion: row.version, note }, idempotencyKey);
      if (action === "changes") return tableExperienceApi.requestChanges(row.id, { expectedVersion: row.version, note }, idempotencyKey);
      if (action === "confirm") return tableExperienceApi.confirm(row.id, { expectedVersion: row.version }, idempotencyKey);
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["table-proposals"] }),
        client.invalidateQueries({ queryKey: ["tables"] }),
        client.invalidateQueries({ queryKey: ["orders"] })
      ]);
    }
  });

  const act = async (row, action, note) => {
    setError("");
    try {
      await command.mutateAsync({ row, action, note });
    } catch (e) {
      setError(errorText(e));
    }
  };

  const rawRows = query.data?.proposals || [];

  // TBL-U10: Instant client-side search & sort over proposal rows
  const rows = useMemo(() => {
    let result = [...rawRows];
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      result = result.filter(
        (r) =>
          String(r.proposalNumber || "").toLowerCase().includes(q) ||
          String(r.tableNumber || "").includes(q) ||
          (r.items || []).some((it) => it.productName?.toLowerCase().includes(q))
      );
    }
    result.sort((a, b) => {
      let valA = a[sortBy] ?? "";
      let valB = b[sortBy] ?? "";
      if (sortBy === "subtotal") {
        valA = Number(valA) || 0;
        valB = Number(valB) || 0;
      } else if (sortBy === "tableNumber") {
        valA = Number(valA) || 0;
        valB = Number(valB) || 0;
      }
      if (valA < valB) return sortDir === "asc" ? -1 : 1;
      if (valA > valB) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
    return result;
  }, [rawRows, search, sortBy, sortDir]);

  const toggleSort = (field) => {
    if (sortBy === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(field);
      setSortDir("desc");
    }
  };

  return (
    <div className="history-page">
      <PageHeader title="طلبات الطاولات الجديدة" breadcrumbs={["الطلبات", "مراجعة طلب الجرسون"]} />
      
      {/* TBL-U10: Toolbar with Status Filter, Search, and Sorting */}
      <div className="history-toolbar">
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          aria-label="تصفية حسب الحالة"
        >
          <option value="WAITING_WAITER">بانتظار الجرسون</option>
          <option value="UNDER_REVIEW">تحت المراجعة</option>
          <option value="NEEDS_CHANGES">مطلوب تعديل</option>
          <option value="CONFIRMED">مؤكدة</option>
          <option value="REJECTED">مرفوضة</option>
        </select>

        <div style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
          <Search size={16} style={{ position: "absolute", right: "12px", color: "var(--text-secondary)" }} />
          <input
            type="text"
            placeholder="بحث برقم المقترح، الطاولة، أو الصنف..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ paddingRight: "36px", minWidth: "260px" }}
            aria-label="بحث في المقترحات"
          />
        </div>
      </div>

      {error && <p role="alert">{error}</p>}

      <div className="history-table-wrapper">
        <table className="history-table">
          <thead>
            <tr>
              <th onClick={() => toggleSort("proposalNumber")} style={{ cursor: "pointer", userSelect: "none" }}>
                رقم المقترح {sortBy === "proposalNumber" && (sortDir === "asc" ? "↑" : "↓")}
              </th>
              <th onClick={() => toggleSort("tableNumber")} style={{ cursor: "pointer", userSelect: "none" }}>
                الطاولة {sortBy === "tableNumber" && (sortDir === "asc" ? "↑" : "↓")}
              </th>
              <th>الأصناف</th>
              <th onClick={() => toggleSort("subtotal")} style={{ cursor: "pointer", userSelect: "none" }}>
                الإجمالي {sortBy === "subtotal" && (sortDir === "asc" ? "↑" : "↓")}
              </th>
              <th>الحالة</th>
              <th>الإجراء</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={{ fontVariantNumeric: "tabular-nums" }}>{r.proposalNumber}</td>
                <td style={{ fontVariantNumeric: "tabular-nums" }}>{r.tableNumber}</td>
                <td>{r.items.map((x) => `${x.productName} × ${x.quantity}`).join("، ")}</td>
                <td style={{ fontVariantNumeric: "tabular-nums" }}><Money value={r.subtotal} /></td>
                <td>{r.status}</td>
                <td>
                  {r.status === "WAITING_WAITER" && (
                    <button disabled={command.isPending} onClick={() => act(r, "start")}>
                      بدء المراجعة
                    </button>
                  )}
                  {r.status === "UNDER_REVIEW" && (
                    <>
                      <ConfirmAction
                        title="تأكيد الطلب"
                        message="بعد التأكيد يبدأ خصم المخزون والتحضير."
                        pending={command.isPending}
                        onConfirm={() => act(r, "confirm")}
                      >
                        <span>تأكيد</span>
                      </ConfirmAction>
                      <ConfirmAction
                        title="طلب تعديل"
                        requireReason
                        pending={command.isPending}
                        onConfirm={(note) => act(r, "changes", note)}
                      >
                        <span>طلب تعديل</span>
                      </ConfirmAction>
                      <ConfirmAction
                        title="رفض المقترح"
                        requireReason
                        danger
                        pending={command.isPending}
                        onConfirm={(note) => act(r, "reject", note)}
                      >
                        <span>رفض</span>
                      </ConfirmAction>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: "20px", color: "var(--text-secondary)" }}>
                  لا توجد مقترحات تطابق البحث أو الحالة المحددة.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <ServerPagination
        meta={readPageMeta(query.data?.pageMeta, rows.length)}
        onPageChange={setPage}
        disabled={query.isFetching}
        label="مقترح"
      />
    </div>
  );
}
