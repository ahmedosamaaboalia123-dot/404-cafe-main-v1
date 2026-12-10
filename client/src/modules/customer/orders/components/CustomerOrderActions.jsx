import { useState } from "react";
import SharedPublicOperations from "@/shared/components/SharedPublicOperations";
import { hasPendingPublicOperation, verifyPublicTrackedOperation } from "@/api/idempotency";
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
  const [verifiedScope, setVerifiedScope] = useState(null);

  if (!access?.orderActionToken) return null;

  const status = String(order.status || "").toUpperCase();
  const version = Number(order.version ?? order.eventSequence ?? 0) || 0;

  const run = async (fn, onSuccess) => {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await fn();
      onSuccess?.();
      await onChanged?.();
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  };

  const scopes = [
    ["public-orders.append", "إضافة المنتجات"],
    ["public-orders.cancel", "طلب الإلغاء"],
    ["public-orders.receive", "تأكيد الاستلام"],
    ["public-orders.review", "التقييم"],
  ];
  const check = async (scope, acknowledgeCompleted = false) => {
    setPending(true);
    setError("");
    try {
      const result = await verifyPublicTrackedOperation(scope, String(number),
        (recoveryToken) => customerOrdersApi.actionStatus(number, access.orderActionToken, scope, recoveryToken),
        { acknowledgeCompleted, acknowledge: key => customerOrdersApi.actionStatus(number, access.orderActionToken, scope, key, true) });
      setVerifiedScope(result.status === "COMPLETED" && !result.cleared ? scope : null);
      if (result.status === "COMPLETED") {
        if (scope === "public-orders.review") setReviewSubmitted(true);
        await onChanged?.();
        setError("تم تأكيد تنفيذ الإجراء السابق. راجع بيانات الطلب قبل بدء إجراء جديد.");
      } else if (result.cleared) {
        setError("ثبت عدم تنفيذ الإجراء السابق. يمكنك المحاولة من جديد.");
      } else {
        setError("النتيجة غير محسومة، لا تكرر الإجراء. تواصل مع الكافيه.");
      }
    } catch (e) { setError(message(e)); }
    finally { setPending(false); }
  };
  const active = ACTIVE_STATUSES.includes(status);
  const canReceive =
    status === "OUT_FOR_DELIVERY" &&
    String(order.customerReceiptStatus).toUpperCase() === "AVAILABLE";
  const canReview = ["COMPLETED", "DELIVERED"].includes(status) && !reviewSubmitted;

  return (
    <section className="tracking-section-card tracking-actions">
      <h3 className="tracking-section-title">إجراءات الطلب</h3>
      <SharedPublicOperations key={number} loadRemote={()=>customerOrdersApi.pendingActions(number,access.orderActionToken)} localFilter={async()=>intent=>intent===String(number)} inspect={entry=>customerOrdersApi.actionStatus(number,access.orderActionToken,entry.scope,entry.key)} acknowledge={entry=>customerOrdersApi.actionStatus(number,access.orderActionToken,entry.scope,entry.key,true)} onChanged={onChanged}/>

      {error && <p role="alert" className="tracking-error">{error}</p>}
      {scopes.filter(([scope]) => hasPendingPublicOperation(scope, String(number))).map(([scope, label]) => (
        <div key={scope}>
          <button type="button" disabled={pending} style={{ minHeight: 44 }} onClick={() => check(scope)}>تحقق من إجراء معلق: {label}</button>
          {verifiedScope === scope && <button type="button" disabled={pending} style={{ minHeight: 44 }} onClick={() => check(scope, true)}>أقر بأن الإجراء السابق تم تنفيذه</button>}
        </div>
      ))}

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
            run(() =>
              customerOrdersApi.cancel(
                number,
                { reason, expectedVersion: version },
                access.orderActionToken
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
            run(() =>
              customerOrdersApi.receive(
                number,
                { expectedVersion: version },
                access.orderActionToken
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
                () =>
                  customerOrdersApi.review(
                    number,
                    {
                      rating,
                      ...(comment.trim() ? { comment: comment.trim() } : {}),
                      expectedOrderVersion: version,
                    },
                    access.orderActionToken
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
