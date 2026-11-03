import { useRef, useState } from "react";
import { ConfirmAction } from "@/shared/components";
import { Link } from "react-router-dom";
import { customerOrdersApi } from "../../api/customerOrders.api";
import { customerStorage } from "../../services/customerStorage";

const message = (e) =>
  e?.response?.data?.error?.messageAr || e?.message || "تعذر تنفيذ العملية";

const ACTIVE_STATUSES = ["PENDING", "CONFIRMED", "PREPARING", "READY", "OUT_FOR_DELIVERY"];

export default function CustomerOrderActions({ order, onChanged, blockCancellation = false }) {
  const number = order.publicOrderNumber || order.orderNumber;
  const access = customerStorage.getOrderAccess(number);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [reviewSubmitted, setReviewSubmitted] = useState(
    String(order.reviewStatus).toUpperCase() === "SUBMITTED"
  );
  const key = useRef(null);

  if (!access?.orderActionToken) return null;

  const status = String(order.status || "").toUpperCase();
  const version = Number(order.version ?? order.eventSequence ?? 0) || 0;

  const run = async (fn, onSuccess) => {
    if (pending) return;
    setPending(true);
    setError("");
    key.current ||= globalThis.crypto?.randomUUID?.() || String(Date.now());
    try {
      await fn(key.current);
      key.current = null;
      onSuccess?.();
      await onChanged?.();
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  };

  const active = ACTIVE_STATUSES.includes(status);
  const canReceive =
    status === "OUT_FOR_DELIVERY" &&
    String(order.customerReceiptStatus).toUpperCase() === "AVAILABLE";
  const canReview = ["COMPLETED", "DELIVERED"].includes(status) && !reviewSubmitted;

  return (
    <section className="tracking-section-card tracking-actions">
      <h3 className="tracking-section-title">إجراءات الطلب</h3>

      {error && <p role="alert" className="tracking-error">{error}</p>}

      {active && (
        <Link
          className="tracking-btn-back"
          to={`/customer/menu?addTo=${encodeURIComponent(number)}`}
        >
          إضافة منتجات للطلب
        </Link>
      )}

      {active && (blockCancellation ? (
        <p role="status" className="tracking-cancel-blocked">
          لا يمكن إلغاء الطلب لأن بعض الأصناف أصبحت جاهزة (READY). برجاء التواصل مع الفرع
          لإتمام الإلغاء.
        </p>
      ) : (
        <ConfirmAction
          title="طلب إلغاء الأوردر"
          message="سيراجع الأدمن الطلب وأثر الدفع قبل التنفيذ."
          requireReason
          pending={pending}
          danger
          onConfirm={(reason) =>
            run((idempotencyKey) =>
              customerOrdersApi.cancel(
                number,
                { reason, expectedVersion: version },
                access.orderActionToken,
                idempotencyKey
              )
            )
          }
        >
          <span>طلب إلغاء الأوردر</span>
        </ConfirmAction>
      ))}

      {canReceive && (
        <ConfirmAction
          title="تأكيد الاستلام"
          message="أكد استلام الطلب لإغلاقه في النظام."
          pending={pending}
          onConfirm={() =>
            run((idempotencyKey) =>
              customerOrdersApi.receive(
                number,
                { expectedVersion: version },
                access.orderActionToken,
                idempotencyKey
              )
            )
          }
        >
          <span>استلام</span>
        </ConfirmAction>
      )}

      {canReview && (
        <div className="tracking-review">
          <label className="tracking-review__label">
            التقييم
            <select
              className="tracking-review__select"
              value={rating}
              onChange={(e) => setRating(Number(e.target.value))}
            >
              {[5, 4, 3, 2, 1].map((x) => (
                <option key={x} value={x}>{x}</option>
              ))}
            </select>
          </label>
          <textarea
            className="tracking-review__input"
            placeholder="اكتب تقييمك"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <button
            type="button"
            disabled={pending}
            className="tracking-review__submit"
            onClick={() =>
              run(
                (idempotencyKey) =>
                  customerOrdersApi.review(
                    number,
                    {
                      rating,
                      ...(comment.trim() ? { comment: comment.trim() } : {}),
                      expectedOrderVersion: version,
                    },
                    access.orderActionToken,
                    idempotencyKey
                  ),
                () => setReviewSubmitted(true)
              )
            }
          >
            إرسال التقييم
          </button>
        </div>
      )}

      {reviewSubmitted && (
        <p role="status" className="tracking-review-success">
          تم إرسال تقييمك لهذا الطلب
        </p>
      )}
    </section>
  );
}
