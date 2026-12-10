import { Router } from 'express';
import { employeeAuth } from '../../platform/auth/employee-auth.middleware.js';
import { requirePermission } from '../../platform/auth/permission.middleware.js';
import { asyncHandler } from '../../platform/http/async-handler.js';
import { idempotentAsyncHandler } from '../../platform/http/idempotent-handler.js';
import { validate } from '../../platform/http/validate.middleware.js';
import { createHash } from 'node:crypto';
import { sendSuccess } from '../../platform/http/response.js';
import { getOperationResult, acknowledgeOperationOutcome, listOpenOperationIntents, isConfirmedFailureProof } from '../../platform/idempotency/idempotency.service.js';
import { AUTH_PERMISSIONS } from '../../shared/constants/auth.constants.js';
import { createGuestGuards } from './table-experience.middleware.js';
import {
  createTableGuestController,
  createTableProposalController
} from './table-experience.controller.js';
import {
  bootstrapBody,
  confirmProposalBody,
  emptyBody,
  guestReviewBody,
  idParams,
  proposalBody,
  tableOperationStatusBody,
  proposalScreenQuery,
  reviewChangeBody
} from './table-experience.validation.js';

export function createTableGuestRouter(d) {
  const r = Router(),
    c = createTableGuestController(d),
    guards = createGuestGuards(d);
  r.post(
    '/table-experience/bootstrap',
    validate({ body: bootstrapBody }),
    asyncHandler(c.bootstrap)
  );
  r.post(
    '/table-experience/order-proposals',
    validate({ body: proposalBody }),
    guards.guest,
    idempotentAsyncHandler('table-experience.propose', c.propose, { publicActor: true })
  );
  r.get('/table-experience/pending-operations', guards.guest, asyncHandler(async (req, res) => {
    const actorId = String(req.guestSession._id);
    const publicActorId = 'public:' + createHash('sha256').update(actorId).digest('hex');
    res.set('Cache-Control', 'no-store');
    return sendSuccess(res, await listOpenOperationIntents([actorId, publicActorId], d.serviceContext));
  }));
  r.post('/table-experience/operation-status', validate({ body: tableOperationStatusBody }), guards.guest,
    asyncHandler(async (req, res) => {
      const { scope, recoveryToken: key, acknowledge } = req.validated.body;
      const sessionId = String(req.guestSession._id);
      const actorId = scope.startsWith('table-service.') ? sessionId : 'public:' + createHash('sha256').update(sessionId).digest('hex');
      res.set('Cache-Control', 'no-store');
      if (acknowledge) return sendSuccess(res, await acknowledgeOperationOutcome({ actorId, scope, key }, d.serviceContext));
      const op = await getOperationResult({ actorId, scope, key }, d.serviceContext);
      const status = op?.status === 'COMPLETED' ? 'COMPLETED' : op?.status === 'FAILED' && isConfirmedFailureProof(op.failureProof) ? 'FAILED' : 'UNKNOWN_OUTCOME';
      return sendSuccess(res, { status, classification: status === 'COMPLETED' ? 'CONFIRMED_COMPLETED' : status === 'FAILED' ? 'CONFIRMED_ROLLED_BACK' : 'INSUFFICIENT_EVIDENCE' });
    }));
  r.get('/table-experience/order-proposals/current', guards.guest, asyncHandler(c.current));
  r.get('/table-experience/active-order', guards.guest, asyncHandler(c.activeOrder));
  r.post(
    '/table-experience/order-proposals/cancel',
    validate({ body: emptyBody }),
    guards.guest,
    idempotentAsyncHandler('table-experience.cancel', c.cancel, { publicActor: true })
  );
  r.post(
    '/table-experience/orders/:id/reviews',
    validate({ params: idParams, body: guestReviewBody }),
    guards.guest,
    idempotentAsyncHandler('table-experience.review', c.review, { publicActor: true })
  );
  return r;
}

export function createTableProposalRouter(d) {
  const r = Router(),
    c = createTableProposalController(d);
  r.use(employeeAuth(d.config, d.authDependencies));
  r.get(
    '/table-order-proposals',
    requirePermission(AUTH_PERMISSIONS.TABLE_PROPOSALS_READ),
    validate({ query: proposalScreenQuery }),
    asyncHandler(c.screen)
  );
  r.get(
    '/table-order-proposals/:id',
    requirePermission(AUTH_PERMISSIONS.TABLE_PROPOSALS_READ),
    validate({ params: idParams }),
    asyncHandler(c.details)
  );
  r.post(
    '/table-order-proposals/:id/start-review',
    requirePermission(AUTH_PERMISSIONS.TABLE_PROPOSALS_REVIEW),
    validate({ params: idParams, body: reviewChangeBody }),
    idempotentAsyncHandler('table-proposals.start-review', c.startReview)
  );
  r.post(
    '/table-order-proposals/:id/request-changes',
    requirePermission(AUTH_PERMISSIONS.TABLE_PROPOSALS_REVIEW),
    validate({ params: idParams, body: reviewChangeBody }),
    idempotentAsyncHandler('table-proposals.request-changes', c.requestChanges)
  );
  r.post(
    '/table-order-proposals/:id/reject',
    requirePermission(AUTH_PERMISSIONS.TABLE_PROPOSALS_REVIEW),
    validate({ params: idParams, body: reviewChangeBody }),
    idempotentAsyncHandler('table-proposals.reject', c.reject)
  );
  r.post(
    '/table-order-proposals/:id/confirm',
    requirePermission(AUTH_PERMISSIONS.TABLE_PROPOSALS_REVIEW),
    validate({ params: idParams, body: confirmProposalBody }),
    idempotentAsyncHandler('table-proposals.confirm', c.confirm)
  );
  return r;
}
