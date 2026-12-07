import { Router } from 'express';
import { z } from 'zod';
import { employeeAuth } from '../auth/employee-auth.middleware.js';
import { asyncHandler } from '../http/async-handler.js';
import { ApiError } from '../http/api-error.js';
import { sendSuccess } from '../http/response.js';
import { validate } from '../http/validate.middleware.js';
import { getOperationResult } from './idempotency.service.js';
import { inspectOperationOutcome } from './operation-reconciliation.js';

const recoveryQuerySchema = z
  .object({
    scope: z.string().trim().min(1).max(120),
    key: z.string().trim().min(1).max(200)
  })
  .strict();

export function createOperationRecoveryRouter({
  config,
  authDependencies,
  authMiddleware = null,
  serviceContext = {}
} = {}) {
  const router = Router();
  router.get(
    '/operations/status',
    authMiddleware ?? employeeAuth(config, authDependencies),
    validate({ query: recoveryQuerySchema }),
    asyncHandler(async (req, res) => {
      // Derive actor identity strictly from authenticated context; NEVER trust client-supplied actorId.
      const actorId = String(req.auth?.actorId ?? '');
      if (!actorId) {
        throw new ApiError({
          code: 'UNAUTHORIZED',
          status: 401,
          messageAr: 'يلزم تسجيل الدخول للاستعلام عن حالة العملية'
        });
      }
      const { scope, key } = req.validated.query;
      const operation = await getOperationResult(
        { actorId, scope, key },
        { operationModel: serviceContext.operationModel }
      );
      if (!operation) {
        throw new ApiError({
          code: 'OPERATION_NOT_FOUND',
          status: 404,
          messageAr: 'لم يتم العثور على سجل لهذه العملية'
        });
      }

      const inspection = await inspectOperationOutcome(operation, serviceContext);
      return sendSuccess(res, {
        scope: operation.scope,
        key: operation.key,
        status: operation.status,
        classification: inspection.classification,
        reason: inspection.reason,
        completedAt: operation.completedAt ?? null,
        failedAt: operation.failedAt ?? null,
        unknownOutcomeAt: operation.unknownOutcomeAt ?? null,
        resourceRefs: operation.resourceRefs ?? inspection.resourceRefs ?? null,
        replayAvailable: Boolean(
          operation.status === 'COMPLETED' &&
            !operation.responsePayloadCompacted &&
            operation.responsePayload !== undefined
        ),
        result: inspection.reconstructedResponse
          ? {
              status: inspection.reconstructedResponse.status,
              reconstructed: Boolean(inspection.reconstructedResponse.reconstructed),
              payload: inspection.reconstructedResponse.payload
            }
          : null
      });
    })
  );
  return router;
}
