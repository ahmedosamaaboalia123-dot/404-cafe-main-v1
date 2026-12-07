import { writeAudit } from '../../platform/audit/audit-writer.js';
import { buildOrderAuditSnapshot } from './order-audit.dto.js';
import { sanitizeAuditPayload } from '../../platform/audit/audit-domain.core.js';
import { getEventLabel } from './action-dictionary.js';

/**
 * AUD-F02 & AUD-S17: Comprehensive Order Lifecycle Audit Service
 * In accordance with ADR-03 and immutable accounting principles:
 * Every single stage of an order's lifecycle (creation, modification, kitchen dispatch,
 * payment, closure, cancellation, or refund) is appended as an immutable ledger record.
 */

/**
 * 1. Records initial order opening / creation.
 */
export async function recordOrderCreatedAudit(params = {}, context = {}) {
  const { order, actor } = params;
  if (!order) throw new Error('Order is required for recording creation audit');

  const orderSnapshot = buildOrderAuditSnapshot(order, { actor, ...context });
  const orderId = orderSnapshot?.orderId || String(order._id || order.id || '');

  return writeAudit(
    {
      module: 'ORDERS',
      eventType: 'ORDER_CREATED',
      action: getEventLabel('ORDER_CREATED'),
      actor,
      entity: {
        type: 'Order',
        id: orderId,
        snapshot: orderSnapshot
      },
      result: 'SUCCESS',
      severity: 'INFO',
      metadataSafe: {
        orderNo: orderSnapshot?.orderNo,
        orderType: orderSnapshot?.orderType,
        table: orderSnapshot?.table?.name || null,
        initialTotal: orderSnapshot?.financials?.total ?? 0,
        itemsCount: orderSnapshot?.items?.length ?? 0
      },
      occurredAt: new Date()
    },
    { nonBlocking: true, ...context }
  );
}

/**
 * 2. Records addition of items to an open order.
 */
export async function recordOrderItemsAddedAudit(params = {}, context = {}) {
  const { order, addedItems = [], actor } = params;
  if (!order) throw new Error('Order is required for recording items addition audit');

  const orderSnapshot = buildOrderAuditSnapshot(order, { actor, ...context });
  const orderId = orderSnapshot?.orderId || String(order._id || order.id || '');

  return writeAudit(
    {
      module: 'ORDERS',
      eventType: 'ORDER_ITEMS_ADDED',
      action: getEventLabel('ORDER_ITEMS_ADDED'),
      actor,
      entity: {
        type: 'Order',
        id: orderId,
        snapshot: orderSnapshot
      },
      result: 'SUCCESS',
      severity: 'INFO',
      metadataSafe: {
        orderNo: orderSnapshot?.orderNo,
        addedItemsCount: addedItems.length,
        addedItems: sanitizeAuditPayload(addedItems),
        newTotal: orderSnapshot?.financials?.total ?? 0
      },
      occurredAt: new Date()
    },
    { nonBlocking: true, ...context }
  );
}

/**
 * 3. Records kitchen/bar dispatch.
 */
export async function recordOrderKitchenSentAudit(params = {}, context = {}) {
  const { order, actor } = params;
  if (!order) throw new Error('Order is required for recording kitchen dispatch audit');

  const orderSnapshot = buildOrderAuditSnapshot(order, { actor, ...context });
  const orderId = orderSnapshot?.orderId || String(order._id || order.id || '');

  return writeAudit(
    {
      module: 'ORDERS',
      eventType: 'ORDER_KITCHEN_SENT',
      action: getEventLabel('ORDER_KITCHEN_SENT'),
      actor,
      entity: {
        type: 'Order',
        id: orderId,
        snapshot: orderSnapshot
      },
      result: 'SUCCESS',
      severity: 'INFO',
      metadataSafe: {
        orderNo: orderSnapshot?.orderNo,
        itemsCount: orderSnapshot?.items?.length ?? 0
      },
      occurredAt: new Date()
    },
    { nonBlocking: true, ...context }
  );
}

/**
 * 4. Records payment receipt and invoicing.
 */
export async function recordOrderPaidAudit(params = {}, context = {}) {
  const { order, paymentDetails = {}, actor } = params;
  if (!order) throw new Error('Order is required for recording payment audit');

  const orderSnapshot = buildOrderAuditSnapshot(order, { actor, ...context });
  const orderId = orderSnapshot?.orderId || String(order._id || order.id || '');

  return writeAudit(
    {
      module: 'ORDERS',
      eventType: 'ORDER_PAID',
      action: getEventLabel('ORDER_PAID'),
      actor,
      entity: {
        type: 'Order',
        id: orderId,
        snapshot: orderSnapshot
      },
      result: 'SUCCESS',
      severity: 'INFO',
      metadataSafe: {
        orderNo: orderSnapshot?.orderNo,
        paidAmount: Number(paymentDetails.paidAmount || orderSnapshot?.financials?.total || 0),
        paymentMethod: paymentDetails.paymentMethod || orderSnapshot?.paymentMethod || 'CASH',
        changeAmount: Number(paymentDetails.changeAmount || 0)
      },
      occurredAt: new Date()
    },
    { nonBlocking: true, ...context }
  );
}

/**
 * 5. Records order closure and table release.
 */
export async function recordOrderClosedAudit(params = {}, context = {}) {
  const { order, actor } = params;
  if (!order) throw new Error('Order is required for recording closure audit');

  const orderSnapshot = buildOrderAuditSnapshot(order, { actor, ...context });
  const orderId = orderSnapshot?.orderId || String(order._id || order.id || '');

  return writeAudit(
    {
      module: 'ORDERS',
      eventType: 'ORDER_CLOSED',
      action: getEventLabel('ORDER_CLOSED'),
      actor,
      entity: {
        type: 'Order',
        id: orderId,
        snapshot: orderSnapshot
      },
      result: 'SUCCESS',
      severity: 'INFO',
      metadataSafe: {
        orderNo: orderSnapshot?.orderNo,
        durationMinutes: orderSnapshot?.openedAt
          ? Math.round((new Date() - new Date(orderSnapshot.openedAt)) / 60000)
          : null
      },
      occurredAt: new Date()
    },
    { nonBlocking: true, ...context }
  );
}

/**
 * 6. Records an order cancellation event in the immutable audit ledger.
 */
export async function recordOrderCancellationAudit(params = {}, context = {}) {
  const { order, reason, actor, authorizedBy, parentEventId } = params;
  if (!order) throw new Error('Order is required for recording cancellation audit');

  const orderSnapshot = buildOrderAuditSnapshot(order, { actor, ...context });
  const orderId = orderSnapshot?.orderId || String(order._id || order.id || '');

  const metadata = sanitizeAuditPayload({
    reason: reason || 'إلغاء الطلب بواسطة المستخدم',
    parentEventId: parentEventId ? String(parentEventId) : null,
    originalOrderNo: orderSnapshot?.orderNo ?? null,
    totalAtCancellation: orderSnapshot?.financials?.total ?? 0,
    itemsCount: orderSnapshot?.items?.length ?? 0,
    authorizedBy: authorizedBy
      ? {
          id: String(authorizedBy.id || authorizedBy._id || ''),
          name: authorizedBy.name || null,
          roleName: authorizedBy.roleName || null
        }
      : null
  });

  return writeAudit(
    {
      module: 'ORDERS',
      eventType: 'ORDER_CANCELLED',
      action: getEventLabel('ORDER_CANCELLED'),
      actor,
      entity: {
        type: 'Order',
        id: orderId,
        snapshot: orderSnapshot
      },
      result: 'SUCCESS',
      severity: 'WARNING',
      metadataSafe: metadata,
      occurredAt: new Date()
    },
    { nonBlocking: true, ...context }
  );
}

/**
 * 7. Records an item void (deletion of a single line item) as a sequential ledger event.
 */
export async function recordItemVoidAudit(params = {}, context = {}) {
  const { order, voidedItem, reason, actor, authorizedBy } = params;
  if (!order) throw new Error('Order is required for recording item void audit');

  const orderSnapshot = buildOrderAuditSnapshot(order, { actor, ...context });
  const orderId = orderSnapshot?.orderId || String(order._id || order.id || '');

  const metadata = sanitizeAuditPayload({
    reason: reason || 'حذف صنف من الطلب',
    originalOrderNo: orderSnapshot?.orderNo ?? null,
    voidedItem: voidedItem
      ? {
          productId: String(voidedItem.productId || voidedItem.product || ''),
          name: voidedItem.name || voidedItem.nameAr || '',
          quantity: Number(voidedItem.quantity) || 1,
          unitPrice: Number(voidedItem.unitPrice || voidedItem.price) || 0,
          total: Number(voidedItem.total || voidedItem.totalPrice) || 0
        }
      : null,
    authorizedBy: authorizedBy
      ? {
          id: String(authorizedBy.id || authorizedBy._id || ''),
          name: authorizedBy.name || null,
          roleName: authorizedBy.roleName || null
        }
      : null
  });

  return writeAudit(
    {
      module: 'ORDERS',
      eventType: 'ORDER_ITEM_VOIDED',
      action: getEventLabel('ORDER_ITEM_VOIDED'),
      actor,
      entity: {
        type: 'Order',
        id: orderId,
        snapshot: orderSnapshot
      },
      result: 'SUCCESS',
      severity: 'WARNING',
      metadataSafe: metadata,
      occurredAt: new Date()
    },
    { nonBlocking: true, ...context }
  );
}

/**
 * 8. Records an order refund (full or partial) as a sequential ledger event.
 */
export async function recordOrderRefundAudit(params = {}, context = {}) {
  const { order, refundDetails = {}, reason, actor, authorizedBy } = params;
  if (!order) throw new Error('Order is required for recording refund audit');

  const orderSnapshot = buildOrderAuditSnapshot(order, { actor, ...context });
  const orderId = orderSnapshot?.orderId || String(order._id || order.id || '');

  const metadata = sanitizeAuditPayload({
    reason: reason || 'استرجاع مالي للطلب',
    originalOrderNo: orderSnapshot?.orderNo ?? null,
    refundAmount: Number(refundDetails.amount) || Number(orderSnapshot?.financials?.total) || 0,
    refundType: refundDetails.type || (refundDetails.amount === orderSnapshot?.financials?.total ? 'FULL' : 'PARTIAL'),
    paymentMethod: refundDetails.paymentMethod || orderSnapshot?.paymentMethod || 'CASH',
    refundedItems: Array.isArray(refundDetails.items) ? refundDetails.items : [],
    authorizedBy: authorizedBy
      ? {
          id: String(authorizedBy.id || authorizedBy._id || ''),
          name: authorizedBy.name || null,
          roleName: authorizedBy.roleName || null
        }
      : null
  });

  return writeAudit(
    {
      module: 'ORDERS',
      eventType: 'ORDER_REFUNDED',
      action: getEventLabel('ORDER_REFUNDED'),
      actor,
      entity: {
        type: 'Order',
        id: orderId,
        snapshot: orderSnapshot
      },
      result: 'SUCCESS',
      severity: 'CRITICAL',
      metadataSafe: metadata,
      occurredAt: new Date()
    },
    { nonBlocking: true, ...context }
  );
}

/**
 * 9. Records kitchen preparation ticket state changes (sent, prepared, cancelled).
 */
export async function recordKitchenTicketAudit(params = {}, context = {}) {
  const { order, ticket, actionType = 'ORDER_KITCHEN_SENT', actor } = params;
  if (!order) throw new Error('Order is required for recording kitchen ticket audit');

  const orderSnapshot = buildOrderAuditSnapshot(order, { actor, ...context });
  const orderId = orderSnapshot?.orderId || String(order._id || order.id || '');

  return writeAudit(
    {
      module: 'ORDERS',
      eventType: actionType,
      action: getEventLabel(actionType, 'إرسال تذكرة التحضير للمطبخ'),
      actor,
      entity: {
        type: 'Order',
        id: orderId,
        snapshot: orderSnapshot
      },
      result: 'SUCCESS',
      severity: 'INFO',
      metadataSafe: sanitizeAuditPayload({
        orderNo: orderSnapshot?.orderNo,
        ticketId: ticket?.id || ticket?._id || null,
        station: ticket?.station || 'BAR_AND_KITCHEN',
        itemsCount: ticket?.items?.length ?? orderSnapshot?.items?.length ?? 0
      }),
      occurredAt: new Date()
    },
    { nonBlocking: true, ...context }
  );
}
