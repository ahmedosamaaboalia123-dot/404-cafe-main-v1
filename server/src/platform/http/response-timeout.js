import { getRequestContext, runWithRequestContext } from '../context/request-context.js';
import { ApiError } from './api-error.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function isReadMethod(method) {
  return READ_METHODS.has(String(method || 'GET').toUpperCase());
}

export function responseTimeout(timeoutMs) {
  const effectiveTimeoutMs = Math.max(1, Number(timeoutMs) || 15_000);
  return function responseDeadline(req, res, next) {
    const controller = new AbortController();
    const deadlineAt = Date.now() + effectiveTimeoutMs;
    const isRead = isReadMethod(req.method);
    let settled = false;

    req.abortController = controller;
    req.signal = controller.signal;
    req.deadlineAt = deadlineAt;
    res.locals.requestDeadlineAt = deadlineAt;
    res.locals.timedOut = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      res.locals.timedOut = true;

      const isMutation = !isRead;
      const idempotencyKey =
        req.idempotencyKey ||
        (typeof req.headers?.['idempotency-key'] === 'string'
          ? req.headers['idempotency-key'].trim()
          : null);

      const timeoutError = isMutation
        ? new ApiError({
            code: 'UNKNOWN_OPERATION_OUTCOME',
            status: 503,
            messageAr:
              'انتهت مهلة الطلب دون تأكيد النتيجة، يرجى مراجعة الحالة قبل إعادة المحاولة',
            retryable: false,
            details: {
              unknownOutcome: true,
              reason: 'HTTP_DEADLINE_EXCEEDED',
              ...(idempotencyKey ? { idempotencyKey } : {})
            }
          })
        : new ApiError({
            code: 'REQUEST_TIMEOUT',
            status: 503,
            messageAr: 'استغرق الطلب وقتًا أطول من المسموح',
            retryable: true,
            details: {
              reason: 'HTTP_DEADLINE_EXCEEDED'
            }
          });

      if (!controller.signal.aborted) {
        controller.abort(timeoutError);
      }

      if (!res.headersSent && !res.writableEnded && !res.destroyed) {
        next(timeoutError);
      }
    }, effectiveTimeoutMs);
    timer.unref?.();

    const clear = () => {
      settled = true;
      clearTimeout(timer);
    };
    const onClose = () => {
      clear();
      // Abort read-only queries immediately if the client disconnects before response finishes.
      // For mutations, keep the in-flight server transaction alive so it finishes atomically.
      if (!res.writableEnded && isRead && !controller.signal.aborted) {
        controller.abort(new Error('CLIENT_DISCONNECTED'));
      }
    };

    res.once('finish', clear);
    res.once('close', onClose);

    const existingContext = getRequestContext();
    runWithRequestContext(
      {
        ...existingContext,
        deadlineAt,
        signal: controller.signal
      },
      () => next()
    );
  };
}
