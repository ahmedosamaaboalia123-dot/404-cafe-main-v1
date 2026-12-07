import { useState, useMemo, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { RefreshCw, Users, Bookmark, Coffee, AlertTriangle, ArrowLeftRight, Clock, Calendar } from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import TableTransferModal from "../components/TableTransferModal";
import TableReservationModal from "../components/TableReservationModal";
import { useTablesBoard } from "../hooks/order.queries";
import { useTransferSession, useReserveTable, useReleaseReservation } from "../hooks/order.mutations";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import { getAdminSocket } from "@/realtime/socketManager";
import "../styles/TablesScreen.css";

const SECTION_LABELS = {
  MAIN: "صالة رئيسية",
  TERRACE: "تراس",
  FAMILY: "عائلات",
  VIP: "VIP"
};

function formatSittingDuration(openedAt) {
  if (!openedAt) return null;
  const start = new Date(openedAt).getTime();
  const now = Date.now();
  const diffMinutes = Math.max(0, Math.floor((now - start) / (1000 * 60)));
  if (diffMinutes < 60) {
    return `${diffMinutes} د`;
  }
  const hours = Math.floor(diffMinutes / 60);
  const mins = diffMinutes % 60;
  return `${hours} س ${mins} د`;
}

export default function TablesScreen() {
  const navigate = useNavigate();
  const [filterTab, setFilterTab] = useState("ALL"); // ALL | EMPTY | OCCUPIED | RESERVED
  const [searchQuery, setSearchQuery] = useState("");
  const [transferTable, setTransferTable] = useState(null);
  const [reservationTable, setReservationTable] = useState(null);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const { data, isLoading, error, refetch, isFetching } = useTablesBoard();
  const transfer = useTransferSession();
  const reserve = useReserveTable();
  const releaseRes = useReleaseReservation();

  // TBL-U09: Live socket connection state and pulse badge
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
      refetch();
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
  }, [refetch]);

  // Instant real-time updates on table events
  useRealtimeRoom({
    scope: "tables:screen",
    rooms: ["admin:tables", "admin:orders"],
    enabled: true,
    onEvent: () => refetch()
  });

  const tables = data?.tables || [];
  const summary = data?.summary || {};

  const filteredTables = useMemo(() => {
    return tables.filter((t) => {
      if (filterTab === "EMPTY" && t.occupancy !== "EMPTY") return false;
      if (filterTab === "OCCUPIED" && t.occupancy !== "OCCUPIED") return false;
      if (filterTab === "RESERVED" && t.occupancy !== "RESERVED") return false;
      if (searchQuery.trim()) {
        const query = searchQuery.trim().toLowerCase();
        const numMatch = String(t.tableNumber).includes(query);
        const nameMatch = t.reservationDetails?.customerName?.toLowerCase().includes(query);
        const phoneMatch = t.reservationDetails?.customerPhone?.includes(query);
        return numMatch || nameMatch || phoneMatch;
      }
      return true;
    });
  }, [tables, filterTab, searchQuery]);

  const openTable = (table) => {
    if (table.occupancy === "OCCUPIED" || table.occupancy === "RESERVED") {
      navigate(`/admin/orders/tables/${table.id}`);
    } else {
      navigate(`/admin/orders/sales/table/${table.id}`);
    }
  };

  // Keyboard navigation & Hotkeys (TBL-U21)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) {
        if (e.key === "Escape") {
          e.target.blur();
        }
        return;
      }

      if (e.key === "ArrowRight") {
        e.preventDefault();
        setFocusedIndex((prev) => Math.max(0, prev - 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setFocusedIndex((prev) => Math.min(filteredTables.length - 1, prev + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setFocusedIndex((prev) => Math.max(0, prev - 4));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setFocusedIndex((prev) => Math.min(filteredTables.length - 1, prev + 4));
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (filteredTables[focusedIndex]) {
          openTable(filteredTables[focusedIndex]);
        }
      } else if (e.key === "1") {
        setFilterTab("ALL");
      } else if (e.key === "2") {
        setFilterTab("EMPTY");
      } else if (e.key === "3") {
        setFilterTab("OCCUPIED");
      } else if (e.key === "4") {
        setFilterTab("RESERVED");
      } else if (e.key === "F9") {
        e.preventDefault();
        const firstEmpty = tables.find((t) => t.occupancy === "EMPTY");
        if (firstEmpty) {
          navigate(`/admin/orders/sales/table/${firstEmpty.id}`);
        }
      } else if (e.key === "Escape") {
        setFilterTab("ALL");
        setSearchQuery("");
        setFocusedIndex(0);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [tables, filteredTables, focusedIndex, navigate]);

  const availableTables = useMemo(() => {
    return tables.filter(
      (t) => t.id !== transferTable?.id && t.occupancy === "EMPTY" && !t.outOfService
    );
  }, [tables, transferTable]);

  const handleTransferConfirm = async ({ targetTableId, reason }) => {
    if (!transferTable?.session?.id) return;
    try {
      await transfer.mutateAsync({
        sessionId: transferTable.session.id,
        body: {
          targetTableId,
          expectedSessionVersion: transferTable.session.version ?? 0,
          reason
        }
      });
      setTransferTable(null);
      refetch();
    } catch {
      // Error is surfaced through toast/audit
    }
  };

  // TBL-U14: Reserve / Cancel reservation handlers
  const handleReserveConfirm = async (reservationData) => {
    if (!reservationTable?.id) return;
    try {
      await reserve.mutateAsync({
        tableId: reservationTable.id,
        body: {
          ...reservationData,
          expectedVersion: reservationTable.version ?? 0
        }
      });
      setReservationTable(null);
      refetch();
    } catch {
      // Error handled via notification
    }
  };

  const handleReleaseReservation = async (table, e) => {
    e?.stopPropagation?.();
    if (!table?.id) return;
    try {
      await releaseRes.mutateAsync({
        tableId: table.id,
        body: { expectedVersion: table.version ?? 0 }
      });
      refetch();
    } catch {
      // Error handled via notification
    }
  };

  return (
    <div className="tables-page" dir="rtl">
      <div className="tables-header-row">
        <PageHeader title="إدارة الصالة والطاولات" breadcrumbs={["الطلبات", "الطاولات"]} />
        <button
          type="button"
          className="btn-refresh-tables"
          onClick={() => refetch()}
          disabled={isFetching}
          title="تحديث فوري (F9)"
        >
          <RefreshCw size={14} className={isFetching ? "spin" : ""} />
        </button>
      </div>

      {error && (
        <p role="alert" className="tables-error">
          <AlertTriangle size={16} />
          {error?.response?.data?.message || error?.message}
        </p>
      )}

      {/* High-density filter bar & Quick KPI summary */}
      <div className="tables-toolbar">
        <div className="tables-filter-tabs">
          <button
            type="button"
            className={`tables-filter-tab ${filterTab === "ALL" ? "active" : ""}`}
            onClick={() => setFilterTab("ALL")}
          >
            الكل ({summary.total || tables.length})
          </button>
          <button
            type="button"
            className={`tables-filter-tab tables-filter-tab--free ${filterTab === "EMPTY" ? "active" : ""}`}
            onClick={() => setFilterTab("EMPTY")}
          >
            الشاغرة ({summary.empty ?? tables.filter((t) => t.occupancy === "EMPTY").length})
          </button>
          <button
            type="button"
            className={`tables-filter-tab tables-filter-tab--busy ${filterTab === "OCCUPIED" ? "active" : ""}`}
            onClick={() => setFilterTab("OCCUPIED")}
          >
            المشغولة ({summary.occupied ?? tables.filter((t) => t.occupancy === "OCCUPIED").length})
          </button>
          <button
            type="button"
            className={`tables-filter-tab tables-filter-tab--reserved ${filterTab === "RESERVED" ? "active" : ""}`}
            onClick={() => setFilterTab("RESERVED")}
          >
            المحجوزة ({summary.reserved ?? tables.filter((t) => t.occupancy === "RESERVED").length})
          </button>
        </div>

        <div className="tables-search-wrap">
          <input
            type="text"
            className="tables-search-input"
            placeholder="بحث برقم الطاولة أو اسم العميل..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {isLoading ? (
        <div className="tables-loading-box">
          <RefreshCw size={24} className="spin" />
          <span>جاري تحميل بيانات الصالة...</span>
        </div>
      ) : (
        <div className="tables-grid">
          {filteredTables.map((table, idx) => {
            const isBusy = table.occupancy === "OCCUPIED";
            const isReserved = table.occupancy === "RESERVED";
            const disabled = table.occupancy === "OUT_OF_SERVICE";
            const isFree = table.occupancy === "EMPTY";

            let cardClass = "table-card";
            if (disabled) cardClass += " table-card--disabled";
            else if (isBusy) cardClass += " table-card--busy";
            else if (isReserved) cardClass += " table-card--reserved";
            else if (isFree) cardClass += " table-card--free";
            if (idx === focusedIndex) cardClass += " table-card--focused";

            return (
              <button
                key={table.id}
                className={cardClass}
                onClick={() => openTable(table)}
                onMouseEnter={() => setFocusedIndex(idx)}
                type="button"
                disabled={disabled}
              >
                <div className="table-card__top">
                  <span className="table-card__number">{table.tableNumber}</span>
                  <div className="table-card__top-actions">
                    {isBusy && (
                      <button
                        type="button"
                        className="btn-quick-transfer"
                        title="نقل الطاولة والجلسة"
                        onClick={(e) => {
                          e.stopPropagation();
                          setTransferTable(table);
                        }}
                      >
                        <ArrowLeftRight size={13} />
                      </button>
                    )}
                    {isFree && (
                      <button
                        type="button"
                        className="btn-quick-reserve"
                        title="حجز مسبق للطاولة"
                        onClick={(e) => {
                          e.stopPropagation();
                          setReservationTable(table);
                        }}
                      >
                        <Calendar size={13} />
                      </button>
                    )}
                    {isReserved && (
                      <button
                        type="button"
                        className="btn-quick-release"
                        title="إلغاء وفك الحجز"
                        onClick={(e) => handleReleaseReservation(table, e)}
                        disabled={releaseRes.isPending}
                      >
                        <Bookmark size={13} />
                      </button>
                    )}
                    <span className="table-card__badge">
                      {disabled ? "معطلة" : isBusy ? "مشغولة" : isReserved ? "محجوزة" : "شاغرة"}
                    </span>
                  </div>
                </div>

                <div className="table-card__meta">
                  <span className="table-card__section">
                    {SECTION_LABELS[table.section] || "صالة"}
                  </span>
                  <span className="table-card__capacity" title={`السعة: ${table.capacity || 4} مقاعد`}>
                    <Users size={12} />
                    {table.capacity || 4}
                  </span>
                  {isBusy && table.session?.guestCount && (
                    <span className="table-card__guests" title={`عدد الضيوف: ${table.session.guestCount}`}>
                      {table.session.guestCount} ضيف
                    </span>
                  )}
                  {isBusy && table.session?.openedAt && (
                    <span className="table-card__sitting-timer" title="مدة الجلوس">
                      <Clock size={11} />
                      {formatSittingDuration(table.session.openedAt)}
                    </span>
                  )}
                </div>

                {isBusy && (
                  <div className="table-card__order-info">
                    <span className="table-card__ready-pill">
                      {table.order?.progress?.ready || 0}/{table.order?.progress?.total || 0} جاهز
                    </span>
                    {table.order?.total && (
                      <span className="table-card__total-pill">
                        {table.order.total} ج.م
                      </span>
                    )}
                  </div>
                )}

                {isReserved && table.reservationDetails && (
                  <div className="table-card__reservation-info">
                    <span className="table-card__res-name" title={table.reservationDetails.customerName}>
                      <Bookmark size={11} />
                      {table.reservationDetails.customerName}
                    </span>
                    <span className="table-card__res-count">
                      {table.reservationDetails.guestCount || 2} أفراد
                    </span>
                  </div>
                )}

                {isFree && (
                  <div className="table-card__free-hint">
                    <Coffee size={13} />
                    <span>متاحة للطلب</span>
                  </div>
                )}
              </button>
            );
          })}

          {!filteredTables.length && (
            <div className="tables-empty-state">
              <span>لا توجد طاولات تطابق البحث أو الفلتر المحدد.</span>
            </div>
          )}
        </div>
      )}

      {/* Quick Transfer Table Modal (TBL-U07) */}
      <TableTransferModal
        isOpen={Boolean(transferTable)}
        onClose={() => setTransferTable(null)}
        onConfirm={handleTransferConfirm}
        currentTableNumber={transferTable?.tableNumber || ""}
        availableTables={availableTables}
        isPending={transfer.isPending}
      />

      {/* Table Reservation Modal (TBL-U14) */}
      <TableReservationModal
        isOpen={Boolean(reservationTable)}
        onClose={() => setReservationTable(null)}
        onConfirm={handleReserveConfirm}
        tableNumber={reservationTable?.tableNumber || ""}
        isPending={reserve.isPending}
      />

      {/* Keyboard Shortcuts Toolbar (TBL-U21) */}
      <footer className="tables-hotkeys-bar" aria-label="اختصارات لوحة المفاتيح">
        <div className="hotkey-item"><kbd>↑↓→←</kbd> <span>التنقل بين الطاولات</span></div>
        <div className="hotkey-item"><kbd>Enter</kbd> <span>فتح الطاولة المحددة</span></div>
        <div className="hotkey-item"><kbd>1 - 4</kbd> <span>تصفية الحالات (الكل، شاغر، مشغول، محجوز)</span></div>
        <div className="hotkey-item"><kbd>F9</kbd> <span>أول طاولة شاغرة</span></div>
        <div className="hotkey-item"><kbd>Esc</kbd> <span>إعادة ضبط البحث</span></div>
      </footer>
    </div>
  );
}
