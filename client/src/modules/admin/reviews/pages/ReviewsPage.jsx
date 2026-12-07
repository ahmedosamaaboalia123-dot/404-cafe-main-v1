import { useMemo, useState } from "react";
import {
  Star,
  MessageSquare,
  Eye,
  EyeOff,
  Filter,
  RotateCcw,
  SlidersHorizontal,
  User,
  Clock,
  ShieldCheck,
  Edit3,
  X,
  CheckCircle2,
  AlertTriangle
} from "lucide-react";
import PageHeader from "@/shared/components/PageHeader/PageHeader";
import Button from "@/shared/components/Button/Button";
import Input from "@/shared/components/Input/Input";
import Select from "@/shared/components/Select/Select";
import { AsyncState, ConflictDialog, DateTime, ServerPagination } from "@/shared/components";
import { isConflict } from "@/api/apiError";
import { can } from "@/modules/auth/permissions/permission";
import { useAuthStore } from "@/store/authStore";
import { REVIEW_STATUSES } from "../adapters/review.adapter";
import { useReviewsList } from "../hooks/review.queries";
import { useModerateReview, useUpdateReview } from "../hooks/review.mutations";
import {
  firstReviewFormError,
  reviewModerationSchema,
  reviewUpdateSchema
} from "../schemas/review.schema";
import "./ReviewsPage.css";

const PAGE_LIMIT = 10;
const STATUS_OPTIONS = Object.entries(REVIEW_STATUSES).map(([value, label]) => ({
  value,
  label
}));

const RATING_OPTIONS = [5, 4, 3, 2, 1].map((value) => ({
  value: String(value),
  label: `${value} نجوم ${"★".repeat(value)}`
}));

// مكون رسم النجوم التفاعلية الأنيقة
function StarRating({ rating = 0, size = 15 }) {
  const score = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return (
    <div className="rev-stars" aria-label={`تقييم ${rating} من 5`}>
      {[1, 2, 3, 4, 5].map((starIdx) => (
        <Star
          key={starIdx}
          size={size}
          className={`rev-star ${starIdx <= score ? "rev-star--filled" : "rev-star--empty"}`}
        />
      ))}
      <span className="rev-star-score">{Number(rating || 0).toFixed(0)}/5</span>
    </div>
  );
}

// نافذة إدارة وإشراف التقييم
function ReviewManageModal({ review, open, onClose, onChanged }) {
  const [activeTab, setActiveTab] = useState("MODERATE"); // MODERATE | EDIT
  const [modStatus, setModStatus] = useState(review?.status || "VISIBLE");
  const [modReason, setModReason] = useState("");
  const [modError, setModError] = useState("");
  const [editRating, setEditRating] = useState(String(review?.rating || 5));
  const [editComment, setEditComment] = useState(review?.comment ?? "");
  const [editError, setEditError] = useState("");

  const moderate = useModerateReview(review?.id);
  const update = useUpdateReview(review?.id);

  if (!open || !review) return null;

  const submitModeration = (event) => {
    event.preventDefault();
    const parsed = reviewModerationSchema.safeParse({
      status: modStatus,
      reason: modReason.trim(),
      expectedVersion: Number(review.version ?? 0)
    });
    if (!parsed.success) {
      setModError(firstReviewFormError(parsed));
      return;
    }
    setModError("");
    moderate.mutate(parsed.data, {
      onSuccess: () => {
        setModReason("");
        onChanged?.();
        onClose();
      }
    });
  };

  const submitUpdate = (event) => {
    event.preventDefault();
    const parsed = reviewUpdateSchema.safeParse({
      rating: Number(editRating),
      comment: editComment.trim() ? editComment.trim() : null,
      expectedVersion: Number(review.version ?? 0)
    });
    if (!parsed.success) {
      setEditError(firstReviewFormError(parsed));
      return;
    }
    setEditError("");
    update.mutate(parsed.data, {
      onSuccess: () => {
        onChanged?.();
        onClose();
      }
    });
  };

  return (
    <div className="rev-modal-backdrop" onClick={onClose} dir="rtl">
      <div className="rev-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="rev-modal-header">
          <div className="rev-modal-title">
            <SlidersHorizontal size={18} />
            <h3>إدارة التقييم #{review.id ? review.id.slice(-6) : ""}</h3>
          </div>
          <button type="button" className="rev-modal-close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* ملخص كارت التقييم داخل المودال */}
        <div className="rev-modal-preview">
          <div className="rev-modal-preview-top">
            <div className="rev-user-badge">
              <User size={13} />
              <span>{review.displayName || "ضيف"}</span>
            </div>
            <StarRating rating={review.rating} size={14} />
          </div>
          <p className="rev-modal-preview-comment">
            {review.comment ? `"${review.comment}"` : "— لا يوجد تعليق مكتوب —"}
          </p>
        </div>

        {/* أزرار التبويب */}
        <div className="rev-modal-tabs">
          <button
            type="button"
            className={`rev-modal-tab ${activeTab === "MODERATE" ? "active" : ""}`}
            onClick={() => setActiveTab("MODERATE")}
          >
            <ShieldCheck size={14} />
            <span>الإشراف والظهور</span>
          </button>
          <button
            type="button"
            className={`rev-modal-tab ${activeTab === "EDIT" ? "active" : ""}`}
            onClick={() => setActiveTab("EDIT")}
          >
            <Edit3 size={14} />
            <span>تعديل التقييم والتعليق</span>
          </button>
        </div>

        <div className="rev-modal-body">
          {activeTab === "MODERATE" && (
            <form onSubmit={submitModeration} className="rev-admin-form">
              <Select
                label="حالة الظهور للعامة"
                value={modStatus}
                onChange={(e) => {
                  moderate.resetAttempt();
                  setModError("");
                  setModStatus(e.target.value);
                }}
                options={STATUS_OPTIONS}
              />
              <Input
                label="سبب الإجراء"
                placeholder="اكتب سبب التغيير (3 أحرف على الأقل)..."
                value={modReason}
                onChange={(e) => {
                  moderate.resetAttempt();
                  setModError("");
                  setModReason(e.target.value);
                }}
              />
              {(modError || (moderate.isError && !isConflict(moderate.error))) && (
                <p className="rev-error-box" role="alert">
                  <AlertTriangle size={14} />
                  <span>{modError || moderate.error?.message}</span>
                </p>
              )}
              <div className="rev-modal-actions">
                <Button type="submit" loading={moderate.isPending}>
                  حفظ حالة الإشراف
                </Button>
                <Button type="button" variant="secondary" onClick={onClose}>
                  إلغاء
                </Button>
              </div>
            </form>
          )}

          {activeTab === "EDIT" && (
            <form onSubmit={submitUpdate} className="rev-admin-form">
              <Select
                label="التقييم بالنجوم"
                value={editRating}
                onChange={(e) => {
                  update.resetAttempt();
                  setEditError("");
                  setEditRating(e.target.value);
                }}
                options={RATING_OPTIONS}
              />
              <Input
                label="نص التعليق"
                placeholder="اتركه فارغاً لمسح التعليق..."
                value={editComment}
                onChange={(e) => {
                  update.resetAttempt();
                  setEditError("");
                  setEditComment(e.target.value);
                }}
              />
              {(editError || (update.error && !isConflict(update.error))) && (
                <p className="rev-error-box" role="alert">
                  <AlertTriangle size={14} />
                  <span>{editError || update.error?.message}</span>
                </p>
              )}
              <div className="rev-modal-actions">
                <Button type="submit" loading={update.isPending}>
                  حفظ التعديلات
                </Button>
                <Button type="button" variant="secondary" onClick={onClose}>
                  إلغاء
                </Button>
              </div>
            </form>
          )}
        </div>

        <ConflictDialog
          open={isConflict(moderate.error)}
          onClose={moderate.resetAttempt}
          onReload={async () => {
            moderate.resetAttempt();
            await onChanged?.();
          }}
          pending={false}
        />
        <ConflictDialog
          open={isConflict(update.error)}
          onClose={update.resetAttempt}
          onReload={async () => {
            update.resetAttempt();
            await onChanged?.();
          }}
          pending={false}
        />
      </div>
    </div>
  );
}

export default function ReviewsPage() {
  const permissions = useAuthStore((state) => state.permissions);
  const canRead = can(permissions, "reviews.read");
  const canModerate = can(permissions, "reviews.moderate");

  const [status, setStatus] = useState("");
  const [rating, setRating] = useState("");
  const [page, setPage] = useState(1);
  const [managingReview, setManagingReview] = useState(null);

  const params = useMemo(
    () => ({
      page,
      limit: PAGE_LIMIT,
      ...(status ? { status } : {}),
      ...(rating ? { rating: Number(rating) } : {})
    }),
    [page, status, rating]
  );

  const list = useReviewsList(params);

  if (!canRead) {
    return (
      <div className="reviews-page" dir="rtl">
        <PageHeader title="تقييمات وآراء العملاء" breadcrumbs={["الإدارة", "التقييمات"]} icon={Star} />
        <div className="rev-no-access-box" role="alert">
          <AlertTriangle size={20} />
          <span>ليس لديك صلاحية لعرض سجل التقييمات.</span>
        </div>
      </div>
    );
  }

  const items = list.data?.items || [];
  const summary = list.data?.summary;

  // حساب متوسط التقييم للأصناف الحالية
  const averageRating = useMemo(() => {
    if (!items.length) return "0.0";
    const sum = items.reduce((acc, it) => acc + (Number(it.rating) || 0), 0);
    return (sum / items.length).toFixed(1);
  }, [items]);

  const resetFilters = () => {
    setStatus("");
    setRating("");
    setPage(1);
  };

  return (
    <div className="reviews-page" dir="rtl">
      <PageHeader
        title="تقييمات وآراء العملاء"
        breadcrumbs={["الإدارة", "التقييمات"]}
        icon={Star}
      />

      <div className="reviews-container">
        {/* شريط الإحصائيات الحيوية للتقييمات (Sharp KPI Row) */}
        <div className="rev-kpi-row">
          <article className="rev-kpi-card rev-kpi-card--gold">
            <span className="rev-kpi-title">متوسط التقييمات</span>
            <div className="rev-kpi-val-row">
              <strong className="rev-kpi-val tabular-nums">{averageRating}</strong>
              <StarRating rating={Number(averageRating)} size={16} />
            </div>
            <span className="rev-kpi-note">من إجمالي الأصناف المعروضة</span>
          </article>

          <article className="rev-kpi-card rev-kpi-card--blue">
            <span className="rev-kpi-title">إجمالي التقييمات</span>
            <strong className="rev-kpi-val tabular-nums">{summary?.total ?? 0}</strong>
            <span className="rev-kpi-note">تقييم مسجل في النظام</span>
          </article>

          <article className="rev-kpi-card rev-kpi-card--emerald">
            <span className="rev-kpi-title">التقييمات الظاهرة</span>
            <strong className="rev-kpi-val tabular-nums">{summary?.visible ?? 0}</strong>
            <span className="rev-kpi-note">منشورة وتظهر للعامة</span>
          </article>

          <article className="rev-kpi-card rev-kpi-card--gray">
            <span className="rev-kpi-title">التقييمات المخفية</span>
            <strong className="rev-kpi-val tabular-nums">{summary?.hidden ?? 0}</strong>
            <span className="rev-kpi-note">محجوبة وتحت الإشراف</span>
          </article>
        </div>

        {/* شريط أدوات الفلاتر والبحث (Sharp Filter Toolbar) */}
        <div className="rev-toolbar">
          <div className="rev-toolbar-tabs">
            <button
              type="button"
              className={`rev-tab-btn ${status === "" ? "active" : ""}`}
              onClick={() => {
                setStatus("");
                setPage(1);
              }}
            >
              الكل ({summary?.total ?? 0})
            </button>
            <button
              type="button"
              className={`rev-tab-btn ${status === "VISIBLE" ? "active" : ""}`}
              onClick={() => {
                setStatus("VISIBLE");
                setPage(1);
              }}
            >
              <Eye size={13} />
              <span>الظاهرة ({summary?.visible ?? 0})</span>
            </button>
            <button
              type="button"
              className={`rev-tab-btn ${status === "HIDDEN" ? "active" : ""}`}
              onClick={() => {
                setStatus("HIDDEN");
                setPage(1);
              }}
            >
              <EyeOff size={13} />
              <span>المخفية ({summary?.hidden ?? 0})</span>
            </button>
          </div>

          <div className="rev-toolbar-controls">
            <div className="rev-select-wrap">
              <Select
                value={rating}
                onChange={(e) => {
                  setRating(e.target.value);
                  setPage(1);
                }}
                placeholder="تصفية بالنجوم (الكل)"
                options={RATING_OPTIONS}
              />
            </div>
            {(status || rating) && (
              <button
                type="button"
                className="rev-btn-reset"
                onClick={resetFilters}
                title="إلغاء الفلاتر"
              >
                <RotateCcw size={13} />
                <span>إعادة ضبط</span>
              </button>
            )}
          </div>
        </div>

        {/* جدول التقييمات ERP الكثيف والأنيق (Sharp ERP Table) */}
        <div className="rev-table-card">
          <div className="rev-table-header">
            <h3>سجل آراء وتقييمات العملاء</h3>
            <span className="rev-table-count">عرض {items.length} تقييم</span>
          </div>

          <AsyncState
            loading={list.isLoading}
            error={list.error}
            onRetry={list.refetch}
            empty={false}
          >
            {items.length === 0 ? (
              <div className="rev-empty-state">
                <MessageSquare size={36} className="rev-empty-icon" />
                <strong>لا توجد تقييمات مطابقة للفلاتر</strong>
                <p>جرب تغيير الفلاتر الحالية أو إعادة تعيينها لعرض كافة النتائج.</p>
              </div>
            ) : (
              <div className="rev-table-wrap">
                <table className="rev-table">
                  <thead>
                    <tr>
                      <th style={{ width: "45px" }}>#</th>
                      <th style={{ width: "100px" }}>الطلب</th>
                      <th style={{ width: "160px" }}>العميل</th>
                      <th style={{ width: "140px" }}>التقييم</th>
                      <th>التعليق والملاحظات</th>
                      <th style={{ width: "110px" }}>الحالة</th>
                      <th style={{ width: "140px" }}>تاريخ الإرسال</th>
                      {canModerate && <th style={{ width: "90px" }}>إجراء</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((review, idx) => {
                      const isVisible = review.status === "VISIBLE";
                      return (
                        <tr key={review.id}>
                          <td className="rev-cell-id" title={review.id}>
                            {idx + 1 + (page - 1) * PAGE_LIMIT}
                          </td>
                          <td className="rev-cell-order">
                            {review.orderId ? (
                              <span className="rev-order-tag">
                                #{review.orderId.slice(-6)}
                              </span>
                            ) : (
                              <span className="rev-muted-tag">—</span>
                            )}
                          </td>
                          <td className="rev-cell-customer">
                            <div className="rev-customer-info">
                              <span className="rev-avatar-box">
                                <User size={13} />
                              </span>
                              <span className="rev-customer-name">
                                {review.displayName || "عميل ضيف"}
                              </span>
                            </div>
                          </td>
                          <td>
                            <StarRating rating={review.rating} size={14} />
                          </td>
                          <td className="rev-cell-comment">
                            {review.comment ? (
                              <p className="rev-comment-text">{review.comment}</p>
                            ) : (
                              <span className="rev-comment-empty">
                                — بدون تعليق مكتوب —
                              </span>
                            )}
                          </td>
                          <td>
                            <span
                              className={`rev-status-pill ${
                                isVisible
                                  ? "rev-status-pill--visible"
                                  : "rev-status-pill--hidden"
                              }`}
                            >
                              {isVisible ? <Eye size={11} /> : <EyeOff size={11} />}
                              <span>{review.statusLabel}</span>
                            </span>
                          </td>
                          <td className="rev-cell-date">
                            <div className="rev-date-wrap">
                              <Clock size={12} className="rev-date-icon" />
                              <DateTime value={review.submittedAt} />
                            </div>
                          </td>
                          {canModerate && (
                            <td>
                              <button
                                type="button"
                                className="rev-btn-manage"
                                onClick={() => setManagingReview(review)}
                                title="إدارة وحالة التقييم"
                              >
                                <SlidersHorizontal size={13} />
                                <span>إدارة</span>
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="rev-pagination-wrap">
              <ServerPagination
                meta={list.data?.pageMeta}
                onPageChange={setPage}
                disabled={list.isFetching}
                label="تقييم"
              />
            </div>
          </AsyncState>
        </div>
      </div>

      {/* مودال إدارة وإشراف التقييم */}
      <ReviewManageModal
        review={managingReview}
        open={Boolean(managingReview)}
        onClose={() => setManagingReview(null)}
        onChanged={list.refetch}
      />
    </div>
  );
}
