import { OperationRequest } from './operation-request.model.js';
import { applyAdministrativeReconciliation } from './idempotency.service.js';
import { writeAudit } from '../audit/audit-writer.js';

export const RECOVERY_CLASS = Object.freeze({
  CONFIRMED_COMPLETED: 'CONFIRMED_COMPLETED',
  CONFIRMED_ROLLED_BACK: 'CONFIRMED_ROLLED_BACK',
  ACTIVE_PROCESSING: 'ACTIVE_PROCESSING',
  EXTERNAL_EFFECT_PENDING: 'EXTERNAL_EFFECT_PENDING',
  INCONSISTENT_RECORDS: 'INCONSISTENT_RECORDS',
  INSUFFICIENT_EVIDENCE: 'INSUFFICIENT_EVIDENCE',
  MANUAL_REVIEW_REQUIRED: 'MANUAL_REVIEW_REQUIRED'
});

const adapterRegistry = new Map();

export function registerReconciliationAdapter(scopePrefix, adapter) {
  if (!scopePrefix || typeof adapter !== 'function') {
    throw new TypeError('scopePrefix and adapter function are required');
  }
  adapterRegistry.set(scopePrefix, adapter);
}

function findAdapter(scope) {
  if (!scope) return null;
  if (adapterRegistry.has(scope)) return adapterRegistry.get(scope);
  for (const [prefix, adapter] of adapterRegistry.entries()) {
    if (scope.startsWith(prefix)) return adapter;
  }
  return null;
}

// Built-in domain reconciliation adapters (read-only evidence inspection)
registerReconciliationAdapter('payments.', async (operation, context = {}) => {
  const models = context.models ?? {};
  const OrderPayment =
    models.OrderPayment ??
    (await import('../../modules/payments/payment.models.js')).OrderPayment;
  const CashDrawerTransaction =
    models.CashDrawerTransaction ??
    (await import('../../modules/drawer/drawer.models.js')).CashDrawerTransaction;

  const payment = await OrderPayment.findOne({ operationRequestId: operation._id }).lean();
  if (!payment) {
    return {
      classification: RECOVERY_CLASS.INSUFFICIENT_EVIDENCE,
      reason: 'NO_AUTHORITATIVE_PAYMENT_RECORD_FOUND',
      evidence: { paymentFound: false },
      reconstructedResponse: null
    };
  }

  const requiresDrawer =
    payment.method === 'CASH' &&
    (payment.collectionMode === 'DIRECT' || payment.status === 'SETTLED');
  let drawerTx = null;
  if (requiresDrawer) {
    if (payment.cashDrawerTransactionId) {
      drawerTx = await CashDrawerTransaction.findById(payment.cashDrawerTransactionId).lean();
    }
    if (!drawerTx) {
      return {
        classification: RECOVERY_CLASS.INCONSISTENT_RECORDS,
        reason: 'PAYMENT_MISSING_EXPECTED_DRAWER_TRANSACTION',
        evidence: { paymentId: String(payment._id), drawerTransactionFound: false },
        reconstructedResponse: null
      };
    }
  }

  return {
    classification: RECOVERY_CLASS.CONFIRMED_COMPLETED,
    reason: 'AUTHORITATIVE_PAYMENT_VERIFIED',
    evidence: {
      paymentId: String(payment._id),
      orderId: String(payment.orderId),
      method: payment.method,
      status: payment.status,
      drawerTransactionId: drawerTx ? String(drawerTx._id) : null
    },
    resourceRefs: {
      paymentId: String(payment._id),
      orderId: String(payment.orderId),
      ...(drawerTx ? { drawerTransactionId: String(drawerTx._id) } : {})
    },
    reconstructedResponse: {
      status: 200,
      reconstructed: true,
      payload: {
        ok: true,
        data: {
          payment: {
            id: String(payment._id),
            paymentNo: payment.paymentNo,
            orderId: String(payment.orderId),
            method: payment.method,
            collectionMode: payment.collectionMode,
            status: payment.status
          }
        },
        meta: { recovered: true }
      }
    }
  };
});

registerReconciliationAdapter('orders.', async (operation, context = {}) => {
  const models = context.models ?? {};
  const Order =
    models.Order ?? (await import('../../modules/orders/order.models.js')).Order;
  const OrderItem =
    models.OrderItem ?? (await import('../../modules/orders/order.models.js')).OrderItem;

  const order = await Order.findOne({ operationRequestId: operation._id }).lean();
  if (!order) {
    return {
      classification: RECOVERY_CLASS.INSUFFICIENT_EVIDENCE,
      reason: 'NO_AUTHORITATIVE_ORDER_RECORD_FOUND',
      evidence: { orderFound: false },
      reconstructedResponse: null
    };
  }
  const itemCount = await OrderItem.countDocuments({ orderId: order._id });
  if (itemCount === 0) {
    return {
      classification: RECOVERY_CLASS.INCONSISTENT_RECORDS,
      reason: 'ORDER_FOUND_WITHOUT_ORDER_ITEMS',
      evidence: { orderId: String(order._id), itemCount: 0 },
      reconstructedResponse: null
    };
  }
  return {
    classification: RECOVERY_CLASS.CONFIRMED_COMPLETED,
    reason: 'AUTHORITATIVE_ORDER_VERIFIED',
    evidence: { orderId: String(order._id), orderNumber: order.orderNumber, itemCount },
    resourceRefs: { orderId: String(order._id), orderNumber: order.orderNumber },
    reconstructedResponse: {
      status: 200,
      reconstructed: true,
      payload: {
        ok: true,
        data: {
          order: {
            id: String(order._id),
            orderNumber: order.orderNumber,
            status: order.status
          }
        },
        meta: { recovered: true }
      }
    }
  };
});

registerReconciliationAdapter('drawer.', async (operation, context = {}) => {
  const models = context.models ?? {};
  const CashDrawerTransaction =
    models.CashDrawerTransaction ??
    (await import('../../modules/drawer/drawer.models.js')).CashDrawerTransaction;

  const tx = await CashDrawerTransaction.findOne({ operationRequestId: operation._id }).lean();
  if (!tx) {
    return {
      classification: RECOVERY_CLASS.INSUFFICIENT_EVIDENCE,
      reason: 'NO_AUTHORITATIVE_DRAWER_TRANSACTION_FOUND',
      evidence: { drawerTransactionFound: false },
      reconstructedResponse: null
    };
  }
  return {
    classification: RECOVERY_CLASS.CONFIRMED_COMPLETED,
    reason: 'AUTHORITATIVE_DRAWER_TRANSACTION_VERIFIED',
    evidence: { drawerTransactionId: String(tx._id), shiftId: String(tx.shiftId) },
    resourceRefs: { drawerTransactionId: String(tx._id), shiftId: String(tx.shiftId) },
    reconstructedResponse: {
      status: 200,
      reconstructed: true,
      payload: {
        ok: true,
        data: { transaction: { id: String(tx._id), shiftId: String(tx.shiftId) } },
        meta: { recovered: true }
      }
    }
  };
});

registerReconciliationAdapter('purchases.', async (operation, context = {}) => {
  const models = context.models ?? {};
  const PurchaseGroup =
    models.PurchaseGroup ??
    (await import('../../modules/purchases/purchase.models.js')).PurchaseGroup;

  const group = await PurchaseGroup.findOne({ operationRequestId: operation._id }).lean();
  if (!group) {
    return {
      classification: RECOVERY_CLASS.INSUFFICIENT_EVIDENCE,
      reason: 'NO_AUTHORITATIVE_PURCHASE_RECORD_FOUND',
      evidence: { purchaseFound: false },
      reconstructedResponse: null
    };
  }
  return {
    classification: RECOVERY_CLASS.CONFIRMED_COMPLETED,
    reason: 'AUTHORITATIVE_PURCHASE_VERIFIED',
    evidence: { purchaseGroupId: String(group._id) },
    resourceRefs: { purchaseGroupId: String(group._id) },
    reconstructedResponse: {
      status: 200,
      reconstructed: true,
      payload: {
        ok: true,
        data: { purchaseGroup: { id: String(group._id) } },
        meta: { recovered: true }
      }
    }
  };
});

registerReconciliationAdapter('media.', async (operation, context = {}) => {
  const models = context.models ?? {};
  const MediaAsset =
    models.MediaAsset ??
    (await import('../../modules/media/media.model.js')).MediaAsset;
  const asset = await MediaAsset.findOne({ operationRequestId: operation._id }).lean();
  if (!asset) {
    return {
      classification: RECOVERY_CLASS.INSUFFICIENT_EVIDENCE,
      reason: 'NO_MEDIA_ASSET_FOUND',
      evidence: { assetFound: false },
      reconstructedResponse: null
    };
  }
  if (asset.status === 'UPLOADING') {
    return {
      classification: RECOVERY_CLASS.EXTERNAL_EFFECT_PENDING,
      reason: 'MEDIA_EXTERNAL_UPLOAD_STAGED',
      evidence: { assetId: String(asset._id), status: asset.status },
      reconstructedResponse: null
    };
  }
  if (asset.status === 'READY') {
    return {
      classification: RECOVERY_CLASS.CONFIRMED_COMPLETED,
      reason: 'MEDIA_ASSET_READY',
      evidence: { assetId: String(asset._id), status: asset.status },
      resourceRefs: { assetId: String(asset._id) },
      reconstructedResponse: {
        status: 200,
        reconstructed: true,
        payload: { ok: true, data: { asset: { id: String(asset._id), status: asset.status } }, meta: { recovered: true } }
      }
    };
  }
  return {
    classification: RECOVERY_CLASS.MANUAL_REVIEW_REQUIRED,
    reason: `MEDIA_ASSET_STATUS_${asset.status}`,
    evidence: { assetId: String(asset._id), status: asset.status },
    reconstructedResponse: null
  };
});

/**
 * Read-only authoritative inspection of a single OperationRequest record.
 * Never mutates business data or operation state.
 */
export async function inspectOperationOutcome(operation, context = {}) {
  const now = context.now ?? new Date();
  if (!operation) {
    return {
      classification: RECOVERY_CLASS.INSUFFICIENT_EVIDENCE,
      reason: 'OPERATION_RECORD_MISSING',
      evidence: null,
      reconstructedResponse: null
    };
  }

  if (operation.status === 'COMPLETED') {
    return {
      classification: RECOVERY_CLASS.CONFIRMED_COMPLETED,
      reason: 'DURABLE_COMPLETED_OPERATION_RECORD',
      evidence: {
        operationId: String(operation._id),
        completedAt: operation.completedAt ?? null,
        resourceRefs: operation.resourceRefs ?? null,
        replayCompacted: Boolean(operation.responsePayloadCompacted)
      },
      reconstructedResponse:
        !operation.responsePayloadCompacted && operation.responsePayload !== undefined
          ? {
              status: operation.responseStatus ?? 200,
              reconstructed: false,
              payload: operation.responsePayload
            }
          : null
    };
  }

  if (operation.status === 'FAILED') {
    return {
      classification: RECOVERY_CLASS.CONFIRMED_ROLLED_BACK,
      reason: 'DURABLE_FAILED_OPERATION_RECORD',
      evidence: {
        operationId: String(operation._id),
        failedAt: operation.failedAt ?? null
      },
      reconstructedResponse: null
    };
  }

  if (
    operation.status === 'PROCESSING' &&
    operation.leaseUntil &&
    new Date(operation.leaseUntil) > now
  ) {
    return {
      classification: RECOVERY_CLASS.ACTIVE_PROCESSING,
      reason: 'LEASE_CURRENTLY_ACTIVE',
      evidence: {
        operationId: String(operation._id),
        leaseUntil: operation.leaseUntil
      },
      reconstructedResponse: null
    };
  }

  // PROCESSING (expired lease) or UNKNOWN_OUTCOME — inspect authoritative domain evidence
  const adapter = findAdapter(operation.scope);
  if (!adapter) {
    return {
      classification: RECOVERY_CLASS.MANUAL_REVIEW_REQUIRED,
      reason: 'NO_RECONCILIATION_ADAPTER_FOR_SCOPE',
      evidence: { operationId: String(operation._id), scope: operation.scope },
      reconstructedResponse: null
    };
  }

  return adapter(operation, context);
}

/**
 * Authorized state-changing repair using verified authoritative evidence.
 * Never fabricates business records or alters financial balances.
 */
export async function repairOperationFromEvidence(operation, context = {}) {
  if (context.recoveryAuthority !== 'ADMIN_RECONCILIATION') {
    throw Object.assign(new Error('ADMIN_RECONCILIATION authority is required for state repair'), {
      code: 'RECONCILIATION_AUTHORITY_REQUIRED',
      status: 403
    });
  }
  const inspection = await inspectOperationOutcome(operation, context);
  if (
    inspection.classification !== RECOVERY_CLASS.CONFIRMED_COMPLETED ||
    operation.status === 'COMPLETED'
  ) {
    return { repaired: false, inspection };
  }

  const updated = await applyAdministrativeReconciliation(
    operation._id,
    {
      expectedStatus: operation.status,
      expectedFencingToken: operation.fencingToken ?? 1,
      nextStatus: 'COMPLETED',
      responseStatus: inspection.reconstructedResponse?.status ?? 200,
      responsePayload: inspection.reconstructedResponse?.payload ?? null,
      resourceRefs: inspection.resourceRefs ?? null,
      note: inspection.reason
    },
    context
  );

  if (context.auditModel || context.session) {
    await writeAudit(
      {
        eventType: 'OPERATION_RECONCILED_COMPLETED',
        category: 'SYSTEM',
        module: 'idempotency',
        action: 'operation.reconcile',
        actor: { type: context.actorType ?? 'SYSTEM', id: context.actorId ?? 'reconciliation' },
        entity: { type: 'OperationRequest', id: String(operation._id) },
        result: 'SUCCESS',
        severity: 'INFO',
        metadataSafe: {
          scope: operation.scope,
          classification: inspection.classification,
          reason: inspection.reason
        },
        requestId: context.requestId ?? null
      },
      { ...context, requireTransaction: false }
    ).catch(() => null);
  }

  return { repaired: true, operation: updated, inspection };
}

/**
 * P01-F15: Read-only diagnostic helper aligned with the ACTUAL OperationRequest schema
 * (actorId, scope, key, status, leaseOwner, leaseUntil, fencingToken, attemptCount, etc.).
 */
export async function inspectStaleOperations({
  now = new Date(),
  limit = 100,
  OperationModel = OperationRequest
} = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 500);
  const query = {
    $or: [
      { status: 'UNKNOWN_OUTCOME' },
      { status: 'PROCESSING', leaseUntil: { $lte: now } }
    ]
  };

  const [records, totalCount] = await Promise.all([
    OperationModel.find(query)
      .sort({ updatedAt: 1 })
      .limit(safeLimit)
      .select({
        actorId: 1,
        scope: 1,
        key: 1,
        status: 1,
        leaseOwner: 1,
        leaseUntil: 1,
        fencingToken: 1,
        attemptCount: 1,
        lastProgressAt: 1,
        unknownOutcomeAt: 1,
        permanentDeduplication: 1,
        resourceRefs: 1,
        createdAt: 1,
        updatedAt: 1
      })
      .lean(),
    OperationModel.countDocuments(query)
  ]);

  return {
    inspectedAt: now.toISOString(),
    totalStaleOrUnknown: totalCount,
    returnedCount: records.length,
    records: records.map((record) => ({
      id: String(record._id),
      actorId: record.actorId,
      scope: record.scope,
      key: record.key,
      status: record.status,
      leaseOwner: record.leaseOwner ?? null,
      leaseUntil: record.leaseUntil ?? null,
      fencingToken: record.fencingToken ?? 0,
      attemptCount: record.attemptCount ?? 0,
      lastProgressAt: record.lastProgressAt ?? null,
      unknownOutcomeAt: record.unknownOutcomeAt ?? null,
      permanentDeduplication: Boolean(record.permanentDeduplication),
      resourceRefs: record.resourceRefs ?? null,
      createdAt: record.createdAt ?? null,
      updatedAt: record.updatedAt ?? null
    }))
  };
}
