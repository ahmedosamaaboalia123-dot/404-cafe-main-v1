import { useState, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Users } from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import Button from "@/shared/components/Button/Button";
import Input from "@/shared/components/Input/Input";
import Select from "@/shared/components/Select/Select";
import { AsyncState, ServerPagination } from "@/shared/components";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import { getAdminSocket } from "@/realtime/socketManager";
import { queryKeys } from "@/api/queryKeys";
import { useDebounce } from "@/shared/hooks/useDebounce";
import { useEmployeesScreen } from "../hooks/employee.queries";
import AddEmployeeForm from "../components/AddEmployeeForm";
import EmployeesTable from "../components/EmployeesTable";
import EmployeesTableSkeleton from "../components/EmployeesTableSkeleton";
import "./EmployeesPage.css";

export default function EmployeesPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10); // EMP-U11: Dynamic rows per page
  const debouncedSearch = useDebounce(search, 500);
  const query = useEmployeesScreen({
    page,
    limit,
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    ...(status ? { status } : {}),
  });
  const screen = query.data;
  const employees = screen?.employees || [];
  const roles = screen?.roles || [];
  const summary = screen?.summary || { total: 0, active: 0, pendingDevices: 0 };

  const searchInputRef = useRef(null);
  const realtimeDebounceRef = useRef(null); // EMP-C15: Debounce ref

  // EMP-U13: Keyboard shortcuts for dense ERP operations
  useEffect(() => {
    const handleKeyDown = (e) => {
      const activeTag = document.activeElement?.tagName;
      const isInput = ["INPUT", "TEXTAREA", "SELECT"].includes(activeTag);
      if (e.key === "Escape") {
        if (search) setSearch("");
        if (document.activeElement) document.activeElement.blur();
      } else if (!isInput && (e.key === "/" || e.key === "F3")) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.altKey && (e.key === "n" || e.key === "N" || e.key === "ى")) {
        e.preventDefault();
        const addNameInput = document.querySelector('input[name="name"]');
        addNameInput?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [search]);

  // EMP-S05: Circuit breaker & resilience tracking for realtime WebSocket drops
  const [isSocketConnected, setIsSocketConnected] = useState(() => {
    try {
      return Boolean(getAdminSocket()?.connected);
    } catch {
      return false;
    }
  });

  useEffect(() => {
    let socket;
    try {
      socket = getAdminSocket();
    } catch {
      setIsSocketConnected(false);
      return;
    }
    if (!socket) return;
    const handleConnect = () => {
      setIsSocketConnected(true);
      queryClient.invalidateQueries({ queryKey: queryKeys.employees.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.attendance.all });
    };
    const handleDisconnect = () => {
      setIsSocketConnected(false);
    };
    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    setIsSocketConnected(Boolean(socket.connected));

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
    };
  }, [queryClient]);

  // EMP-S05: Fallback periodic polling every 30s when socket connection drops
  useEffect(() => {
    if (isSocketConnected) return;
    const interval = setInterval(() => {
      queryClient.invalidateQueries({ queryKey: queryKeys.employees.all });
    }, 30_000);
    return () => clearInterval(interval);
  }, [isSocketConnected, queryClient]);

  // EMP-C15: Event-scoped and debounced realtime cache invalidation preventing HTTP Stampede
  useRealtimeRoom({
    scope: "employees:list",
    rooms: ["admin:employees"],
    enabled: true,
    onEvent: (event) => {
      if (realtimeDebounceRef.current) clearTimeout(realtimeDebounceRef.current);
      realtimeDebounceRef.current = setTimeout(() => {
        const eventType = String(event?.type || event?.name || "");
        if (eventType.includes("attendance")) {
          queryClient.invalidateQueries({ queryKey: queryKeys.attendance.all });
        } else if (eventType.includes("device") || eventType.includes("employee")) {
          queryClient.invalidateQueries({ queryKey: queryKeys.employees.all });
        } else {
          queryClient.invalidateQueries({ queryKey: queryKeys.employees.all });
          queryClient.invalidateQueries({ queryKey: queryKeys.attendance.all });
        }
      }, 300);
    },
  });

  return (
    <div className="employees-page" dir="rtl">
      <PageHeader title="الموظفون" breadcrumbs={["الرئيسية", "الموظفون"]} icon={Users} />
      <div className="employees-shell">
        <div className="employees-tab">
          <div className="employee-summary">
            <article>
              <span>الإجمالي</span>
              <strong>{summary.total ?? 0}</strong>
            </article>
            <article>
              <span>النشطون</span>
              <strong>{summary.active ?? 0}</strong>
            </article>
            <article>
              <span>أجهزة بانتظار الاعتماد</span>
              <strong>{summary.pendingDevices ?? 0}</strong>
            </article>
            <article
              className="sync-status-card"
              style={{
                borderRadius: "0px",
                border: isSocketConnected ? "1px solid #166534" : "1px solid #854d0e",
                background: isSocketConnected ? "rgba(5, 46, 22, 0.4)" : "rgba(66, 32, 6, 0.4)"
              }}
            >
              <span>حالة التزامن</span>
              <strong style={{ fontSize: "12px", color: isSocketConnected ? "#4ade80" : "#fde047" }}>
                {isSocketConnected ? "🟢 متزامن لحظياً" : "🟡 صمود دوري (30s)"}
              </strong>
            </article>
          </div>
          <AddEmployeeForm roles={roles} />
          <section className="employee-table-card" aria-label="بحث الموظفين">
            <div className="employee-filters">
              <div style={{ position: "relative", flex: "1 1 180px", minWidth: "180px" }}>
                <Input
                  ref={searchInputRef}
                  label="بحث (/)"
                  name="employeeSearch"
                  placeholder="ابحث بالاسم، الكود، المنصب، أو الهاتف"
                  value={search}
                  onChange={(event) => { setSearch(event.target.value); setPage(1); }}
                />
                {/* EMP-U10: Realtime live search loading spinner & quick clear */}
                <div style={{ position: "absolute", left: "8px", top: "28px", display: "flex", alignItems: "center", gap: "4px" }}>
                  {query.isFetching && (
                    <Loader2 size={15} className="search-spinner animate-spin" style={{ color: "#806e62" }} />
                  )}
                  {search && (
                    <button
                      type="button"
                      onClick={() => { setSearch(""); setPage(1); searchInputRef.current?.focus(); }}
                      aria-label="مسح البحث"
                      style={{
                        background: "transparent",
                        border: "none",
                        cursor: "pointer",
                        color: "#9ca3af",
                        fontSize: "14px",
                        fontWeight: "bold",
                        padding: "2px"
                      }}
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
              <Select
                label="الحالة"
                name="employeeStatus"
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value);
                  setPage(1);
                }}
                options={[
                  { value: "ACTIVE", label: "نشط" },
                  { value: "INACTIVE", label: "موقوف" },
                ]}
                placeholder="كل الحالات"
              />
              <Button variant="secondary" disabled={query.isFetching} onClick={() => query.refetch()}>
                تحديث
              </Button>
            </div>
            {/* EMP-U14: Accounting table skeleton loader ensuring CLS = 0 */}
            {query.isLoading ? (
              <EmployeesTableSkeleton rowsCount={limit} />
            ) : query.error ? (
              <div style={{ padding: "20px", textAlign: "center" }}>
                <p className="employee-alert error" role="alert">{query.error?.message || "تعذر تحميل الموظفين"}</p>
                <Button variant="secondary" onClick={() => query.refetch()}>إعادة المحاولة</Button>
              </div>
            ) : employees.length === 0 ? (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "10px", padding: "28px 20px" }}>
                <p style={{ margin: 0, color: "#6b7280" }}>
                  {search || status ? "لا توجد نتائج مطابقة لمعايير البحث الحالية" : "لا يوجد موظفون مسجلون حالياً"}
                </p>
                {(search || status) && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setSearch("");
                      setStatus("");
                      setPage(1);
                      searchInputRef.current?.focus();
                    }}
                  >
                    تفريغ البحث والفلترة
                  </Button>
                )}
              </div>
            ) : (
              <EmployeesTable employees={employees} roles={roles} page={query.data?.pageMeta?.page || page} />
            )}
            <ServerPagination
              meta={screen?.pageMeta}
              onPageChange={setPage}
              onLimitChange={(newLimit) => {
                setLimit(newLimit);
                setPage(1);
              }}
              limitOptions={[10, 25, 50, 100]}
              disabled={query.isFetching}
              label="موظف"
            />
          </section>
        </div>
      </div>
    </div>
  );
}
