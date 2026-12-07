import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  Archive,
  Check,
  Copy,
  Eye,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Users
} from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { can } from "@/modules/auth/permissions/permission";
import { useDebounce } from "@/shared/hooks/useDebounce";
import { AsyncState, ConfirmAction, Money, ServerPagination } from "@/shared/components";
import { useRealtimeRoom } from "@/realtime/useRealtimeRoom";
import { useSuppliersScreen } from "../hooks/supplier.queries";
import { useArchiveSupplier, useDeleteSupplier, useUnarchiveSupplier } from "../hooks/supplier.mutations";
import AddSupplierModal from "./AddSupplierModal";
import "./SuppliersTable.css";

function SupplierRow({ row, index, canUpdate, canDelete, onOpen, onEdit, onRefetch, onToast }) {
  const [copied, setCopied] = useState(false);
  const remove = useDeleteSupplier(row.id, {
    onSuccess: () => {
      onToast?.(`تم حذف المورد «${row.name}» بنجاح`);
      onRefetch();
    }
  });
  const archive = useArchiveSupplier(row.id, {
    onSuccess: () => {
      onToast?.(`تم أرشفة المورد «${row.name}» بنجاح`);
      onRefetch();
    }
  });
  const unarchive = useUnarchiveSupplier(row.id, {
    onSuccess: () => {
      onToast?.(`تم تفعيل المورد «${row.name}» بنجاح`);
      onRefetch();
    }
  });

  const copyPhone = (e) => {
    e.stopPropagation();
    navigator.clipboard?.writeText?.(row.phone)?.catch?.(() => {});
    setCopied(true);
    onToast?.(`تم نسخ هاتف «${row.name}»: ${row.phone}`);
    setTimeout(() => setCopied(false), 2000);
  };

  const openWhatsApp = (e) => {
    e.stopPropagation();
    const cleanDigits = String(row.phone).replace(/\D/g, "");
    const intlPhone = cleanDigits.startsWith("0") ? `2${cleanDigits}` : cleanDigits;
    const msg = encodeURIComponent(`مرحبًا ${row.contactPerson || row.name}، بخصوص حسابكم لدى 404 Coffee ERP:\nرصيد الدين: ${row.debtBalance} ج.م\nرصيد المستحقات: ${row.receivableBalance} ج.م`);
    window.open(`https://wa.me/${intlPhone}?text=${msg}`, "_blank");
  };

  return (
    <tr className={row.isArchived ? "supplier-row--archived" : ""}>
      <td className="cell-compact">{index}</td>
      <td className="supplier-name-cell">
        <strong>{row.name}</strong>
        {row.isArchived && <span className="archived-tag">مؤرشف</span>}
      </td>
      <td>{row.contactPerson}</td>
      <td dir="ltr" className="phone-interactive-cell">
        <span className="phone-text">{row.phone}</span>
        <button
          type="button"
          className="phone-quick-btn"
          title="نسخ رقم الهاتف"
          onClick={copyPhone}
          aria-label="نسخ الهاتف"
        >
          {copied ? <Check size={14} className="copied-icon" /> : <Copy size={14} />}
        </button>
        <button
          type="button"
          className="phone-quick-btn whatsapp-btn"
          title="محادثة واتساب سريعة"
          onClick={openWhatsApp}
          aria-label="واتساب"
        >
          <MessageCircle size={14} />
        </button>
      </td>
      <td>{row.city}</td>
      <td className="money-col debt-col"><Money value={row.debtBalance}/></td>
      <td className="money-col rec-col"><Money value={row.receivableBalance}/></td>
      <td className="actions-cell">
        <div className="row-actions-group">
          <button type="button" className="action-icon-btn btn-view" title="عرض كشف الحساب" onClick={onOpen}><Eye size={16}/></button>
          {canUpdate && <button type="button" className="action-icon-btn btn-edit" title="تعديل البيانات" onClick={onEdit}><Pencil size={16}/></button>}
          {canUpdate && (
            row.isArchived ? (
              <ConfirmAction
                pending={unarchive.isPending}
                title="إلغاء أرشفة المورد"
                message={`هل تريد تفعيل المورد «${row.name}» مجددًا؟`}
                confirmLabel="تفعيل"
                onConfirm={() => unarchive.mutateAsync({ expectedVersion: row.version })}
              >
                <RotateCcw size={16}/>
              </ConfirmAction>
            ) : (
              <ConfirmAction
                pending={archive.isPending}
                title="أرشفة المورد"
                message={`أرشفة «${row.name}» واستبعاده من شاشات الاختيار النشطة؟`}
                confirmLabel="أرشفة"
                onConfirm={() => archive.mutateAsync({ expectedVersion: row.version })}
              >
                <Archive size={16}/>
              </ConfirmAction>
            )
          )}
          {canDelete && (
            <ConfirmAction
              danger
              pending={remove.isPending}
              title="حذف المورد نهائيًا"
              message={`لن يُحذف «${row.name}» إذا كان مرتبطًا بمواد أو فواتير أو قيود مالية.`}
              confirmLabel="حذف"
              onConfirm={() => remove.mutateAsync({ expectedVersion: row.version })}
            >
              <Trash2 size={16}/>
            </ConfirmAction>
          )}
        </div>
        {(remove.isError || archive.isError || unarchive.isError) && (
          <small className="row-error" role="alert">
            {remove.error?.message || archive.error?.message || unarchive.error?.message}
          </small>
        )}
      </td>
    </tr>
  );
}

export default function SuppliersTable() {
  const navigate = useNavigate();
  const permissions = useAuthStore((state) => state.permissions);
  const searchInputRef = useRef(null);

  const [search, setSearch] = useState("");
  const [city, setCity] = useState("");
  const [status, setStatus] = useState("ACTIVE");
  const [page, setPage] = useState(1);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);

  const debouncedSearch = useDebounce(search, 350);

  const query = useSuppliersScreen({
    page,
    limit: 10,
    search: debouncedSearch || undefined,
    city: city || undefined,
    status
  });

  const data = query.data;
  const rows = data?.suppliers || [];
  const cities = data?.filters?.cities || [];

  const triggerToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Keyboard Hotkeys: '/' for search focus, 'F2' for new supplier, 'Esc' to clear (ISSUE-30)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT") {
        if (e.key === "Escape") {
          e.target.blur();
        }
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "F2" && can(permissions, "suppliers.create")) {
        e.preventDefault();
        setIsAddModalOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [permissions]);

  useRealtimeRoom({
    scope: "suppliers:list",
    rooms: rows.map((row) => `aggregate:Supplier:${row.id}`),
    enabled: rows.length > 0
  });

  const refetch = async () => {
    if (rows.length === 1 && page > 1) setPage((value) => value - 1);
    else await query.refetch();
  };

  return (
    <div className="suppliers-table-card">
      {/* Toast Notification Notification Pill (ISSUE-28) */}
      {toastMessage && (
        <div className="sharp-toast-notification" role="status" aria-live="polite">
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Top Global KPI Ribbon (ISSUE-18 & ISSUE-06) */}
      <div className="supplier-screen-summary">
        <article>
          <span>إجمالي الموردين النشطين</span>
          <strong>{data?.summary.totalSuppliers ?? 0}</strong>
        </article>
        <article className="stat-debt">
          <span>إجمالي ديون الموردين</span>
          <Money value={data?.summary.totalDebt}/>
        </article>
        <article className="stat-rec">
          <span>إجمالي المستحقات لنا</span>
          <Money value={data?.summary.totalReceivable}/>
        </article>
      </div>

      {/* High-Density Action Header Toolbar (ISSUE-18 & ISSUE-48) */}
      <div className="table-card-header">
        <div className="table-card-title">
          <div className="title-users-badge"><Users size={17}/></div>
          <span>دليل الموردين والحسابات</span>
          <div className="cloud-status-pill" title="متصل بسحابة Atlas مع حماية الإديمبوتنسي">
            <span className="cloud-dot"></span>
            <span>سحابي متصل (Atlas)</span>
          </div>
        </div>

        <div className="table-header-actions">
          {can(permissions, "suppliers.create") && (
            <button
              type="button"
              className="btn-add-primary"
              onClick={() => setIsAddModalOpen(true)}
              title="اختصار الكيبورد: F2"
            >
              <Plus size={16} />
              <span>مورد جديد (F2)</span>
            </button>
          )}

          <div className="search-input-wrapper">
            <input
              ref={searchInputRef}
              className="table-search-input"
              placeholder="ابحث بالاسم، المسؤول، الهاتف ( / )"
              value={search}
              onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            />
            <Search size={16} className="table-search-icon"/>
          </div>

          <select
            className="table-filter-select"
            value={city}
            onChange={(e) => { setCity(e.target.value); setPage(1); }}
            aria-label="فلترة بالمدينة"
          >
            <option value="">جميع المدن</option>
            {cities.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select
            className="table-filter-select"
            value={status}
            onChange={(e) => { setStatus(e.target.value); setPage(1); }}
            aria-label="حالة المورد"
          >
            <option value="ACTIVE">النشطون فقط</option>
            <option value="ARCHIVED">المؤرشفون</option>
            <option value="ALL">الكل</option>
          </select>

          <button className="refresh-btn" onClick={() => query.refetch()} disabled={query.isFetching}>
            <RefreshCw size={15}/>
            <span>تحديث</span>
          </button>
        </div>
      </div>

      <AsyncState
        loading={query.isLoading}
        error={query.error}
        onRetry={query.refetch}
        empty={!query.isLoading && rows.length === 0}
        emptyText="لا يوجد موردون يطابقون خيارات البحث والفلترة"
      >
        <div className="table-responsive-container">
          <table className="custom-suppliers-table">
            <thead>
              <tr>
                <th style={{ width: "45px" }}>م</th>
                <th>اسم المورد</th>
                <th>المسؤول</th>
                <th>الهاتف والتواصل</th>
                <th>المدينة</th>
                <th>الديون علينا</th>
                <th>المستحقات لنا</th>
                <th style={{ width: "160px" }}>الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <SupplierRow
                  key={row.id}
                  row={row}
                  index={(page - 1) * (data?.pageMeta?.limit ?? 10) + index + 1}
                  canUpdate={can(permissions, "suppliers.update")}
                  canDelete={can(permissions, "suppliers.update")}
                  onOpen={() => navigate(`/admin/suppliers/${row.id}`)}
                  onEdit={() => navigate(`/admin/suppliers/${row.id}?edit=1`)}
                  onRefetch={refetch}
                  onToast={triggerToast}
                />
              ))}
            </tbody>
          </table>
        </div>
      </AsyncState>

      <ServerPagination meta={data?.pageMeta} onPageChange={setPage} disabled={query.isFetching} label="مورد"/>

      {/* Modal Slide-Over for Clean Zero-Waste Add (ISSUE-18) */}
      <AddSupplierModal
        open={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onCreated={(res) => {
          triggerToast(`تمت إضافة المورد «${res?.supplier?.name ?? "الجديد"}» بنجاح`);
          refetch();
        }}
      />
    </div>
  );
}
