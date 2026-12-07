import mongoose from 'mongoose';
import { validateService } from '../../platform/http/validate-service.js';
import { guestReviewBody } from './table-experience.validation.js';
import { add, multiply, toDecimal128 } from '../../platform/database/decimal.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { ApiError } from '../../platform/http/api-error.js';
import { createOpaqueToken, hashToken } from '../../shared/utils/hash-token.js';
import { appendOrderItems, bindGuestSessionToOrder } from '../orders/order.public-service.js';
import { Order, OrderItem } from '../orders/order.models.js';
import { snapshotForOrder } from '../products/product.public-service.js';
import { openTableOrder } from '../tables/tables.public-service.js';
import { Table, TableSession } from '../tables/tables.models.js';
import { TableGuestSession, TableOrderProposal } from './table-experience.models.js';
import { guestOrderDto } from './table-experience.queries.js';

const defaults = { Table, TableGuestSession, TableOrderProposal };
const orderDefaults = {
  get Order() {
    return mongoose.models.Order;
  }
};
const ZERO = '0';
const GUEST_SESSION_HOURS = 12;

async function nextProposalSequence(entityId, context) {
  try {
    return await nextSequence(`table-order-proposal:${entityId}`, context);
  } catch {
    return 1;
  }
}

async function record(kind, entityId, payload, context) {
  const sequence =
    payload.sequence ??
    (await nextProposalSequence(entityId, context));
  await writeAudit(
    {
      eventType: kind.toUpperCase().replaceAll('.', '_').replaceAll('-', '_'),
      category: 'BUSINESS',
      module: 'table-experience',
      action: kind,
      actor: { type: context.actorType ?? 'GUEST', id: context.actorId },
      entity: { type: 'TableOrderProposal', id: entityId },
      result: 'SUCCESS',
      severity: 'INFO',
      metadataSafe: { ...payload, sequence },
      requestId: context.requestId
    },
    context
  );
  await enqueueDomainEvent(
    {
      aggregateType: 'TableOrderProposal',
      aggregateId: String(entityId),
      eventType: kind,
      payload: { ...payload, sequence },
      sequence
    },
    context
  );
}

export async function bootstrapGuestSession(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tableGuestModels ?? defaults;
      const now = context.now ?? new Date();
      const table = await models.Table.findOne({ tableNumber: input.tableNumber });
      if (!table || table.outOfService)
        throw new ApiError({
          code: 'TABLE_NOT_FOUND',
          status: 404,
          messageAr: 'الطاولة غير موجودة'
        });
      const sequence = await nextSequence('table-guest-session', { ...context, ...tx });
      const tableToken = createOpaqueToken();
      const [session] = await models.TableGuestSession.create(
        [
          {
            guestSessionNumber: `GS-${String(sequence).padStart(8, '0')}`,
            tableId: table._id,
            tableNumber: table.tableNumber,
            tokenHash: hashToken(tableToken),
            qrVersion: table.qrVersion,
            expiresAt: new Date(now.getTime() + GUEST_SESSION_HOURS * 60 * 60 * 1000),
            lastSeenAt: now,
            operationRequestId: context.operationRequestId
          }
        ],
        { session: tx.session }
      );
      return {
        session,
        table: { id: String(table._id), tableNumber: table.tableNumber },
        tableToken,
        expiresAt: session.expiresAt
      };
    },
    context,
    context.transactionOptions
  );
}

export async function submitProposal(guestSession, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tableGuestModels ?? defaults;
      // Same default as the order pricing path: the public catalog snapshot is
      // the source of truth, the port only exists as a test/DI seam.
      const snapshot = context.guestProductsPort?.snapshot ?? snapshotForOrder;
      // Guests may submit multiple carts while earlier ones are still pending
      // review — each proposal gets its own waiter notification downstream.
      // Optimize O(K) sequential waterfall by fetching all item snapshots in parallel (TBL-C16)
      const snapshots = await Promise.all(
        input.items.map((entry) =>
          snapshot(
            {
              productId: entry.productId,
              productSizeId: entry.productSizeId,
              addonIds: entry.addonIds
            },
            { ...context, ...tx }
          )
        )
      );

      const items = [];
      let subtotal = ZERO;
      for (let i = 0; i < input.items.length; i++) {
        const entry = input.items[i];
        const snap = snapshots[i];
        const addonTotal = snap.addons.reduce((sum, addon) => add(sum, addon.price), ZERO);
        const lineSubtotal = multiply(
          add(snap.unitSellingPrice, addonTotal),
          String(entry.quantity)
        );
        subtotal = add(subtotal, lineSubtotal);
        items.push({
          productId: entry.productId,
          productSizeId: entry.productSizeId,
          addonIds: entry.addonIds ?? [],
          productName: snap.product.name,
          typeName: snap.type.name,
          sizeName: snap.size.name,
          unitSellingPrice: toDecimal128(add(snap.unitSellingPrice, addonTotal)),
          quantity: entry.quantity,
          lineSubtotal: toDecimal128(lineSubtotal),
          notes: entry.notes
        });
      }
      const sequence = await nextSequence('table-order-proposal', { ...context, ...tx });
      const [proposal] = await models.TableOrderProposal.create(
        [
          {
            proposalNumber: `PO-${String(sequence).padStart(8, '0')}`,
            guestSessionId: guestSession._id,
            tableId: guestSession.tableId,
            tableNumber: guestSession.tableNumber,
            items,
            subtotal: toDecimal128(subtotal),
            operationRequestId: context.operationRequestId
          }
        ],
        { session: tx.session }
      );
      await record(
        'proposal.created',
        proposal._id,
        {
          proposalId: String(proposal._id),
          proposalNumber: proposal.proposalNumber,
          tableNumber: guestSession.tableNumber,
          sequence: proposal.eventSequence ?? 1
        },
        { ...context, ...tx }
      );
      const notify = context.tableServicesPort?.notifyProposal;
      const serviceCall = notify
        ? await notify(proposal, { ...context, ...tx })
        : { serviceRequest: null, alreadyOpen: false };
      return { proposal, serviceRequest: serviceCall.serviceRequest };
    },
    context,
    context.transactionOptions
  );
}

export async function getCurrentProposal(guestSession, context = {}) {
  const models = context.tableGuestModels ?? defaults;
  return models.TableOrderProposal.findOne({
    guestSessionId: guestSession._id,
    status: { $in: ['WAITING_WAITER', 'UNDER_REVIEW', 'NEEDS_CHANGES'] }
  }).lean();
}

/**
 * The order a table guest is allowed to see: the live order of the table the
 * token is bound to. Returns null (not 404) when the table has no order yet so
 * the guest screen can poll without error handling.
 */
export async function getGuestActiveOrder(guestSession, context = {}) {
  const sessionModels = context.tableSessionModels ?? { TableSession };
  const orderModels = context.orderModels ?? { Order, OrderItem };
  const session = await sessionModels.TableSession.findOne({
    tableId: guestSession.tableId,
    status: { $in: ['OPEN', 'CLOSING'] }
  }).lean();
  if (!session?.activeOrderId) return null;
  const order = await orderModels.Order.findById(session.activeOrderId).lean();
  if (!order || order.status === 'CANCELLED') return null;
  const items = await orderModels.OrderItem.find({ orderId: order._id })
    .sort({ lineNo: 1, _id: 1 })
    .lean();
  return guestOrderDto(order, items, guestSession.tableNumber);
}

export async function cancelProposal(guestSession, proposalId, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tableGuestModels ?? defaults;
      const query = {
        guestSessionId: guestSession._id,
        status: { $in: ['WAITING_WAITER', 'UNDER_REVIEW', 'NEEDS_CHANGES'] }
      };
      if (proposalId) query._id = proposalId;
      const proposal = await models.TableOrderProposal.findOne(query).session(tx.session);
      if (!proposal)
        throw new ApiError({
          code: 'PROPOSAL_CANCEL_CONFLICT',
          status: 409,
          messageAr: 'لا يوجد مقترح نشط للإلغاء'
        });
      proposal.status = 'CANCELLED';
      proposal.eventSequence = (proposal.eventSequence ?? 0) + 1;
      await proposal.save({ session: tx.session });
      await record(
        'proposal.cancelled',
        proposal._id,
        { proposalId: String(proposal._id), sequence: proposal.eventSequence },
        { ...context, ...tx }
      );
      return proposal;
    },
    context,
    context.transactionOptions
  );
}

export async function reviewProposal(proposalId, transition, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tableGuestModels ?? defaults;
      const proposal = await models.TableOrderProposal.findOne({
        _id: proposalId,
        version: transition.expectedVersion
      }).session(tx.session);
      if (!proposal)
        throw new ApiError({
          code: 'PROPOSAL_VERSION_CONFLICT',
          status: 409,
          messageAr: 'المقترح غير موجود أو تغير'
        });
      const from = ['WAITING_WAITER', 'UNDER_REVIEW', 'NEEDS_CHANGES'];
      if (transition.to === 'UNDER_REVIEW' && proposal.status !== 'WAITING_WAITER')
        throw new ApiError({
          code: 'PROPOSAL_REVIEW_CONFLICT',
          status: 409,
          messageAr: 'المقترح غير متاح للمراجعة'
        });
      if (['NEEDS_CHANGES', 'REJECTED'].includes(transition.to) && !from.includes(proposal.status))
        throw new ApiError({
          code: 'PROPOSAL_REVIEW_CONFLICT',
          status: 409,
          messageAr: 'المقترح غير متاح لهذا الإجراء'
        });
      proposal.status = transition.to;
      if (transition.note !== undefined) proposal.reviewNote = transition.note;
      if (Array.isArray(transition.items) && transition.items.length > 0) {
        const snapshot = context.guestProductsPort?.snapshot ?? snapshotForOrder;
        const snapshots = await Promise.all(
          transition.items.map((entry) =>
            snapshot(
              {
                productId: entry.productId,
                productSizeId: entry.productSizeId,
                addonIds: entry.addonIds
              },
              { ...context, ...tx }
            )
          )
        );
        const items = [];
        let subtotal = ZERO;
        for (let i = 0; i < transition.items.length; i++) {
          const entry = transition.items[i];
          const snap = snapshots[i];
          const addonTotal = snap.addons.reduce((sum, addon) => add(sum, addon.price), ZERO);
          const lineSubtotal = multiply(
            add(snap.unitSellingPrice, addonTotal),
            String(entry.quantity)
          );
          subtotal = add(subtotal, lineSubtotal);
          items.push({
            productId: entry.productId,
            productSizeId: entry.productSizeId,
            addonIds: entry.addonIds ?? [],
            productName: snap.product.name,
            typeName: snap.type.name,
            sizeName: snap.size.name,
            unitSellingPrice: toDecimal128(add(snap.unitSellingPrice, addonTotal)),
            quantity: entry.quantity,
            lineSubtotal: toDecimal128(lineSubtotal),
            notes: entry.notes
          });
        }
        proposal.items = items;
        proposal.subtotal = toDecimal128(subtotal);
      }
      proposal.eventSequence = (proposal.eventSequence ?? 0) + 1;
      await proposal.save({ session: tx.session });
      await record(
        `proposal.${transition.to.toLowerCase().replaceAll('_', '-')}`,
        proposal._id,
        { proposalId: String(proposal._id), status: transition.to, sequence: proposal.eventSequence },
        { ...context, ...tx }
      );
      return proposal;
    },
    context,
    context.transactionOptions
  );
}

export async function confirmProposal(proposalId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tableGuestModels ?? defaults;
      const orderModels = context.guestOrderModels ?? orderDefaults;
      const proposal = await models.TableOrderProposal.findOne({
        _id: proposalId,
        version: input.expectedVersion,
        status: { $in: ['WAITING_WAITER', 'UNDER_REVIEW', 'NEEDS_CHANGES'] }
      }).session(tx.session);
      if (!proposal)
        throw new ApiError({
          code: 'PROPOSAL_CONFIRM_CONFLICT',
          status: 409,
          messageAr: 'المقترح غير متاح للتأكيد أو تغير'
        });
      const tableQuery = { _id: proposal.tableId };
      if (input.expectedTableVersion !== undefined) {
        tableQuery.version = input.expectedTableVersion;
      }
      const table = await models.Table.findOne(tableQuery).session(tx.session);
      if (!table || table.outOfService)
        throw new ApiError({
          code: 'TABLE_VERSION_CONFLICT',
          status: 409,
          messageAr: 'الطاولة غير متاحة أو تغيرت'
        });

      const snapshot = context.guestProductsPort?.snapshot;
      if (typeof snapshot === 'function' && Array.isArray(proposal.items) && proposal.items.length > 0) {
        const snapshots = await Promise.all(
          proposal.items.map((item) =>
            snapshot(
              {
                productId: item.productId,
                productSizeId: item.productSizeId,
                addonIds: item.addonIds
              },
              { ...context, ...tx }
            ).catch((err) => {
              if (err instanceof ApiError) throw err;
              return null;
            })
          )
        );
        for (let i = 0; i < proposal.items.length; i++) {
          const item = proposal.items[i];
          const snap = snapshots[i];
          if (snap && (snap?.product?.isAvailable === false || snap?.size?.isAvailable === false)) {
            throw new ApiError({
              code: 'PROPOSAL_ITEM_UNAVAILABLE',
              status: 409,
              messageAr: `الصنف ${snap.product?.name || item.productName} لم يعد متاحاً حالياً`
            });
          }
        }
      }

      const entries = proposal.items.map((item) => ({
        productId: String(item.productId),
        productSizeId: String(item.productSizeId),
        quantity: item.quantity,
        addonIds: (item.addonIds ?? []).map(String),
        notes: item.notes
      }));
      const open = context.tablesModule?.open ?? openTableOrder;
      const append = context.orderModule?.append ?? appendOrderItems;
      const sessionModels = context.tablesModels ?? { TableSession };
      const active = await sessionModels.TableSession.findOne({
        tableId: table._id,
        status: { $in: ['OPEN', 'CLOSING'] }
      }).session(tx.session);
      let order;
      let session;
      if (active?.activeOrderId) {
        let expectedOrderVersion = input.expectedOrderVersion;
        if (expectedOrderVersion === undefined && typeof orderModels.Order?.findById === 'function') {
          const currentOrderDoc = await orderModels.Order.findById(active.activeOrderId).session(tx.session);
          expectedOrderVersion = currentOrderDoc?.version ?? 0;
        }
        const appended = await append(
          active.activeOrderId,
          {
            items: entries,
            ...(expectedOrderVersion !== undefined ? { expectedVersion: expectedOrderVersion } : {})
          },
          { ...context, ...tx }
        );
        order = appended.order;
        session = active;
      } else {
        const opened = await open(
          table._id,
          { items: entries, expectedTableVersion: table.version },
          { ...context, ...tx }
        );
        order = opened.order;
        session = opened.session;
      }
      if (context.ordersPort?.bindGuestSession) {
        await context.ordersPort.bindGuestSession(order._id, proposal.guestSessionId, { ...context, ...tx });
      } else {
        const orderModels = context.guestOrderModels ?? orderDefaults;
        if (typeof orderModels.Order?.findById === 'function') {
          const query = orderModels.Order.findById(order._id);
          const full = typeof query?.session === 'function' ? await query.session(tx.session) : await query;
          if (full) {
            full.tableGuestSessionId = proposal.guestSessionId;
            if (!full.tableNumber && table.tableNumber) {
              full.tableNumber = String(table.tableNumber);
            }
            if (typeof full.save === 'function') {
              await full.save({ session: tx.session });
              order = full;
            }
          }
        }
      }
      proposal.status = 'CONFIRMED';
      proposal.tableSessionId = session._id;
      proposal.confirmedOrderId = order._id;
      proposal.eventSequence = (proposal.eventSequence ?? 0) + 1;
      await proposal.save({ session: tx.session });
      const resolveCalls = context.tableServicesPort?.resolveProposalCalls;
      if (resolveCalls)
        await resolveCalls(proposal._id, { ...context, ...tx, orderNumber: order.orderNumber });
      await record(
        'proposal.confirmed',
        proposal._id,
        {
          proposalId: String(proposal._id),
          orderId: String(order._id),
          sessionId: String(session._id),
          sequence: proposal.eventSequence
        },
        { ...context, ...tx }
      );
      return { proposal, order, session };
    },
    context,
    context.transactionOptions
  );
}

export async function submitGuestReview(guestSession, orderId, input, baseContext = {}) {
  input = validateService(guestReviewBody, input);
  return runInTransaction(async (tx) => {
    const context = { ...baseContext, ...tx };
  const models = context.tableGuestModels ?? defaults;
  const orderModels = context.guestOrderModels ?? orderDefaults;
  const order = await orderModels.Order.findById(orderId).session(context.session).lean();
  if (!order || order.fulfillmentType !== 'DINE_IN' || !['READY', 'COMPLETED'].includes(order.status))
    throw new ApiError({
      code: 'REVIEW_ORDER_NOT_COMPLETED',
      status: 409,
      messageAr: 'التقييم متاح بعد تجهيز طلب الصالة فقط'
    });
  const link = await models.TableOrderProposal.findOne({
    guestSessionId: guestSession._id,
    confirmedOrderId: order._id,
    status: 'CONFIRMED'
  }).session(context.session).lean();
  if (!link) {
    // Waiter-entered orders have no proposal: fall back to seating proof —
    // the guest may rate an order served on their own table.
    const sessionModels = context.tableSessionModels ?? { TableSession };
    const session = order.tableSessionId
      ? await sessionModels.TableSession.findById(order.tableSessionId).session(context.session).lean()
      : null;
    if (!session || String(session.tableId) !== String(guestSession.tableId))
      throw new ApiError({
        code: 'REVIEW_GUEST_NOT_LINKED',
        status: 403,
        messageAr: 'هذا الطلب غير مرتبط بجلستك'
      });
  }
  const submit = context.guestReviewModule?.submit;
  if (!submit)
    throw new ApiError({
      code: 'REVIEW_PORT_UNAVAILABLE',
      status: 503,
      messageAr: 'خدمة التقييمات غير متاحة'
    });
  return submit(
    order._id,
    {
      rating: input.rating,
      comment: input.comment,
      displayName: input.displayName,
      expectedOrderVersion: input.expectedOrderVersion,
      owner: { type: 'GUEST', guestSessionId: guestSession._id }
    },
    { ...context, reviewReadyAllowed: true }
  );

  }, baseContext, baseContext.transactionOptions);
}

export { GUEST_SESSION_HOURS };
