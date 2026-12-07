import mongoose from 'mongoose';
import { nextSequence } from '../../platform/database/sequence.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { toApiString } from '../../platform/database/decimal.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { OutboxEvent } from '../../platform/events/outbox-event.model.js';
import { ApiError } from '../../platform/http/api-error.js';
import { TableServiceRequest, TableServiceStatusEvent } from './table-services.models.js';

const defaults = { TableServiceRequest, TableServiceStatusEvent };
const sessionDefaults = {
  get TableSession() {
    return mongoose.models.TableSession;
  }
};

/**
 * Freezes the guest's proposal into the request so the admin services screen
 * can render the actual order (items, quantities, total) even after the
 * proposal is confirmed or edited.
 */
function buildOrderSnapshot(proposal) {
  const items = (proposal.items ?? []).map((item) => ({
    productId: item.productId ? String(item.productId) : null,
    productName: item.productName,
    typeName: item.typeName ?? null,
    productSizeId: item.productSizeId ? String(item.productSizeId) : null,
    sizeName: item.sizeName ?? null,
    addonIds: (item.addonIds ?? []).map(String),
    quantity: Number(item.quantity) || 0,
    lineSubtotal: toApiString(item.lineSubtotal ?? '0'),
    notes: item.notes ?? ''
  }));
  return {
    proposalNumber: proposal.proposalNumber,
    orderNumber: proposal.orderNumber ?? null,
    lineCount: items.length,
    quantityCount: items.reduce((sum, item) => sum + item.quantity, 0),
    subtotal: toApiString(proposal.subtotal ?? '0'),
    items
  };
}

async function nextServiceSequence(requestId, context) {
  try {
    return await nextSequence(`table-service-request:${requestId}`, context);
  } catch {
    const model = context.outboxModel ?? OutboxEvent;
    if (typeof model.find !== 'function') return 1;
    try {
      const query = model
        .find({ aggregateType: 'TableServiceRequest', aggregateId: String(requestId) })
        .sort({ sequence: -1 })
        .limit(1);
      const scoped = context.session && typeof query.session === 'function' ? query.session(context.session) : query;
      const last = await scoped.lean();
      return (last[0]?.sequence ?? 0) + 1;
    } catch {
      return 1;
    }
  }
}

async function record(kind, requestId, payload, context) {
  const sequence = payload.sequence ?? (await nextServiceSequence(requestId, context));
  const payloadWithSequence = { ...payload, sequence };
  const actorId = context.actorId ?? null;
  const actorType = context.actorType ?? (actorId ? 'EMPLOYEE' : 'GUEST');
  await writeAudit(
    {
      eventType: kind.toUpperCase().replaceAll('.', '_').replaceAll('-', '_'),
      category: 'BUSINESS',
      module: 'table-services',
      action: kind,
      actor: { type: actorType, id: actorId },
      entity: { type: 'TableServiceRequest', id: requestId },
      result: 'SUCCESS',
      severity: 'INFO',
      metadataSafe: payloadWithSequence,
      requestId: context.requestId
    },
    context
  );
  await enqueueDomainEvent(
    {
      aggregateType: 'TableServiceRequest',
      aggregateId: String(requestId),
      eventType: kind,
      payload: payloadWithSequence,
      sequence
    },
    context
  );
}

async function statusEvent(models, request, toStatus, context, tx, note) {
  const actorId = context.actorId ?? null;
  const actorType = context.actorType ?? (actorId ? 'EMPLOYEE' : 'GUEST');
  await models.TableServiceStatusEvent.create(
    [
      {
        serviceRequestId: request._id,
        fromStatus: request.status,
        toStatus,
        actorType,
        actorId,
        note
      }
    ],
    { session: tx.session }
  );
  request.status = toStatus;
  await request.save({ session: tx.session });
}

async function ownerScope(sessionModels, guestSession, session, context = {}) {
  // TSV-S03: Dependency inversion - prefer tablesPort over direct TableSession model
  if (context.tablesPort?.getActiveSessionByTableId) {
    const active = await context.tablesPort.getActiveSessionByTableId(guestSession.tableId, { session });
    if (active) {
      return {
        requestOwnerKey: `SESSION:${active._id}`,
        tableSessionId: active._id,
        activeOrderId: active.activeOrderId ?? null
      };
    }
    return {
      requestOwnerKey: `GUEST:${guestSession._id}`,
      tableSessionId: null,
      activeOrderId: null
    };
  }

  const query = sessionModels.TableSession.findOne({
    tableId: guestSession.tableId,
    status: { $in: ['OPEN', 'CLOSING'] }
  });
  if (session && typeof query.session === 'function') {
    query.session(session);
  }
  const active = await query;
  if (active)
    return {
      requestOwnerKey: `SESSION:${active._id}`,
      tableSessionId: active._id,
      activeOrderId: active.activeOrderId ?? null
    };
  return {
    requestOwnerKey: `GUEST:${guestSession._id}`,
    tableSessionId: null,
    activeOrderId: null
  };
}

export async function createServiceRequest(guestSession, input, context = {}) {
  const models = context.tableServiceModels ?? defaults;
  const sessionModels = context.serviceSessionModels ?? sessionDefaults;
  try {
    return await runInTransaction(
      async (tx) => {
        const scope = await ownerScope(sessionModels, guestSession, tx.session, { ...context, ...tx });
        if (input.type === 'BILL_REQUEST' && !scope.activeOrderId)
          throw new ApiError({
            code: 'BILL_NO_ACTIVE_ORDER',
            status: 409,
            messageAr: 'طلب الحساب يتطلب طلبًا نشطًا على الطاولة'
          });
        const duplicate = await models.TableServiceRequest.findOne({
          requestOwnerKey: scope.requestOwnerKey,
          type: input.type,
          status: { $in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'] }
        }).session(tx.session);
        if (duplicate) {
          // TSV-F10: Track repeated guest calls and emit realtime alert instead of swallowing silently
          duplicate.repeatCount = (duplicate.repeatCount ?? 0) + 1;
          duplicate.lastRepeatedAt = context.now ?? new Date();
          if (typeof duplicate.save === 'function') {
            await duplicate.save({ session: tx.session });
          }
          await record(
            'table-service.repeated',
            duplicate._id,
            {
              serviceRequestId: String(duplicate._id),
              type: duplicate.type,
              tableNumber: guestSession.tableNumber,
              repeatCount: duplicate.repeatCount
            },
            { ...context, ...tx }
          );
          return { serviceRequest: duplicate, alreadyOpen: true };
        }
      const sequence = await nextSequence('table-service-request', { ...context, ...tx });
      try {
        const [serviceRequest] = await models.TableServiceRequest.create(
          [
            {
              serviceRequestNumber: `SR-${String(sequence).padStart(8, '0')}`,
              tableId: guestSession.tableId,
              tableNumberSnapshot: guestSession.tableNumber,
              tableSessionId: scope.tableSessionId,
              guestSessionId: guestSession._id,
              purpose: 'GENERAL',
              requestOwnerKey: scope.requestOwnerKey,
              type: input.type,
              details: input.details,
              problemCategory: input.problemCategory,
              requestedQuantity: input.requestedQuantity,
              priority: input.type === 'REPORT_PROBLEM' ? 'HIGH' : 'NORMAL',
              source: 'GUEST',
              requestedAt: context.now ?? new Date(),
              operationRequestId: context.operationRequestId
            }
          ],
          { session: tx.session }
        );
        await models.TableServiceStatusEvent.create(
          [
            {
              serviceRequestId: serviceRequest._id,
              fromStatus: null,
              toStatus: 'OPEN',
              actorType: context.actorType,
              actorId: context.actorId
            }
          ],
          { session: tx.session }
        );
        await record(
          'table-service.created',
          serviceRequest._id,
          {
            serviceRequestId: String(serviceRequest._id),
            type: input.type,
            tableNumber: guestSession.tableNumber
          },
          { ...context, ...tx }
        );
        return { serviceRequest, alreadyOpen: false };
      } catch (error) {
        if (error?.code !== 11000) throw error;
        const existing = await models.TableServiceRequest.findOne({
          requestOwnerKey: scope.requestOwnerKey,
          type: input.type,
          status: 'OPEN'
        }).session(tx.session);
        if (!existing) throw error;
        return { serviceRequest: existing, alreadyOpen: true };
      }
      },
      context,
      context.transactionOptions
    );
  } catch (error) {
    // Commit-time unique-index conflict (rapid double tap): the winner is
    // already committed, so re-read outside the transaction and reuse it
    // instead of surfacing a raw duplicate-key error.
    if (error?.code !== 11000) throw error;
    const scope = await ownerScope(sessionModels, guestSession, null, context);
    const existing = await models.TableServiceRequest.findOne({
      requestOwnerKey: scope.requestOwnerKey,
      type: input.type,
      status: { $in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'] }
    });
    if (!existing) throw error;
    return { serviceRequest: existing, alreadyOpen: true };
  }
}

export async function createOrderReviewRequest(proposal, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tableServiceModels ?? defaults;
      const sessionModels = context.serviceSessionModels ?? sessionDefaults;

      let active = null;
      if (context.tablesPort?.getActiveSessionByTableId) {
        active = await context.tablesPort.getActiveSessionByTableId(proposal.tableId, { session: tx.session });
      } else {
        const query = sessionModels.TableSession.findOne({
          tableId: proposal.tableId,
          status: { $in: ['OPEN', 'CLOSING'] }
        });
        active =
          tx.session && typeof query.session === 'function'
            ? await query.session(tx.session)
            : await query;
      }
      const requestOwnerKey = active
        ? `SESSION:${active._id}`
        : `GUEST:${proposal.guestSessionId}`;
      // Review requests are scoped per proposal so concurrent carts never hit
      // the single-open-request unique index against each other.
      const scopedKey = `${requestOwnerKey}:proposal:${proposal._id}`;
      const orderSnapshot = buildOrderSnapshot(proposal);
      // TSV-C20: one round-trip when the model supports find(); findOne pair otherwise.
      const openStatuses = { $in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'] };
      let sameProposal;
      let duplicate;
      if (typeof models.TableServiceRequest.find === 'function') {
        const rows = await models.TableServiceRequest.find({
          requestOwnerKey: { $in: [scopedKey, requestOwnerKey] },
          type: 'CALL_WAITER',
          status: openStatuses
        }).session(tx.session);
        sameProposal =
          rows.find(
            (r) => r.requestOwnerKey === scopedKey || String(r.proposalId) === String(proposal._id)
          ) ?? null;
        duplicate = rows.find((r) => r.requestOwnerKey === requestOwnerKey && r !== sameProposal) ?? null;
      } else {
        sameProposal = await models.TableServiceRequest.findOne({
          $or: [{ requestOwnerKey: scopedKey }, { requestOwnerKey, proposalId: proposal._id }],
          type: 'CALL_WAITER',
          status: openStatuses
        }).session(tx.session);
      }
      if (sameProposal) {
        // TSV-D13: Update stale snapshot if proposal items or subtotal changed while still open
        sameProposal.orderSnapshot = orderSnapshot;
        await sameProposal.save({ session: tx.session });
        return { serviceRequest: sameProposal, alreadyOpen: true };
      }
      if (duplicate === undefined) {
        duplicate = await models.TableServiceRequest.findOne({
          requestOwnerKey,
          type: 'CALL_WAITER',
          status: { $in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'] }
        }).session(tx.session);
      }
      if (duplicate) {
        // A plain waiter call opened before the order arrived must become the
        // order review request instead of swallowing the proposal silently.
        // But a request already carrying a *different* proposal must not swallow
        // this one — every proposal gets its own waiter notification.
        if (!duplicate.proposalId) {
          duplicate.proposalId = proposal._id;
          duplicate.purpose = 'ORDER_REVIEW';
          duplicate.tableSessionId = active ? active._id : duplicate.tableSessionId;
          duplicate.orderSnapshot = orderSnapshot;
          await duplicate.save({ session: tx.session });
          await record(
            'table-service.order-attached',
            duplicate._id,
            {
              serviceRequestId: String(duplicate._id),
              type: 'CALL_WAITER',
              purpose: 'ORDER_REVIEW',
              tableNumber: proposal.tableNumber
            },
            { ...context, ...tx }
          );
          return { serviceRequest: duplicate, alreadyOpen: true };
        }
        if (String(duplicate.proposalId) === String(proposal._id)) {
          duplicate.orderSnapshot = orderSnapshot;
          await duplicate.save({ session: tx.session });
          return { serviceRequest: duplicate, alreadyOpen: true };
        }
      }
      const sequence = await nextSequence('table-service-request', { ...context, ...tx });
      const [serviceRequest] = await models.TableServiceRequest.create(
        [
          {
            serviceRequestNumber: `SR-${String(sequence).padStart(8, '0')}`,
            tableId: proposal.tableId,
            tableNumberSnapshot: proposal.tableNumber,
            tableSessionId: active ? active._id : null,
            guestSessionId: proposal.guestSessionId,
            proposalId: proposal._id,
            orderSnapshot,
            purpose: 'ORDER_REVIEW',
            requestOwnerKey: scopedKey,
            type: 'CALL_WAITER',
            source: 'GUEST',
            requestedAt: context.now ?? new Date(),
            operationRequestId: context.operationRequestId
          }
        ],
        { session: tx.session }
      );
      await models.TableServiceStatusEvent.create(
        [
          {
            serviceRequestId: serviceRequest._id,
            fromStatus: null,
            toStatus: 'OPEN',
            actorType: context.actorType,
            actorId: context.actorId
          }
        ],
        { session: tx.session }
      );
      await record(
        'table-service.created',
        serviceRequest._id,
        {
          serviceRequestId: String(serviceRequest._id),
          type: 'CALL_WAITER',
          purpose: 'ORDER_REVIEW',
          proposalId: String(proposal._id)
        },
        { ...context, ...tx }
      );
      return { serviceRequest, alreadyOpen: false };
    },
    context,
    context.transactionOptions
  );
}

export async function acknowledgeServiceRequest(id, input = {}, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tableServiceModels ?? defaults;
      const request = await models.TableServiceRequest.findOne({
        _id: id,
        version: input.expectedVersion,
        status: 'OPEN'
      }).session(tx.session);
      if (!request)
        throw new ApiError({
          code: 'SERVICE_ACKNOWLEDGE_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير متاح للاستلام أو تغير'
        });
      const now = context.now ?? new Date();
      request.acknowledgedAt = now;
      request.acknowledgedBy = context.actorId;
      await statusEvent(models, request, 'IN_PROGRESS', context, tx, input.note);
      await record(
        'table-service.acknowledged',
        request._id,
        {
          serviceRequestId: String(request._id),
          type: request.type,
          tableNumber: request.tableNumberSnapshot
        },
        { ...context, ...tx }
      );
      return request;
    },
    context,
    context.transactionOptions
  );
}

export async function resolveServiceRequest(id, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tableServiceModels ?? defaults;
      const request = await models.TableServiceRequest.findOne({
        _id: id,
        version: input.expectedVersion,
        status: { $in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'] }
      }).session(tx.session);
      if (!request) {
        // TSV-D11: Self-healing idempotency on concurrent resolution:
        // When a second employee attempts to resolve an already resolved request,
        // return the resolved document idempotently instead of throwing a raw 409 conflict.
        if (typeof models.TableServiceRequest.findById === 'function') {
          const already = await models.TableServiceRequest.findById(id).session(tx.session);
          if (already && already.status === 'RESOLVED') {
            return already;
          }
        }
        throw new ApiError({
          code: 'SERVICE_RESOLVE_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير متاح للتعامل أو تغير'
        });
      }
      const now = context.now ?? new Date();
      request.handledAt = now;
      request.handledBy = context.actorId;
      request.resolutionNote = input.resolutionNote;
      request.resultCode = input.resultCode;
      request.responseDurationSeconds = Math.max(
        0,
        Math.round((now.getTime() - request.requestedAt.getTime()) / 1000)
      );
      await statusEvent(models, request, 'RESOLVED', context, tx, input.resolutionNote);
      await record(
        'table-service.resolved',
        request._id,
        {
          serviceRequestId: String(request._id),
          type: request.type,
          tableNumber: request.tableNumberSnapshot,
          responseDurationSeconds: request.responseDurationSeconds
        },
        { ...context, ...tx }
      );
      return request;
    },
    context,
    context.transactionOptions
  );
}

export async function adminCancelServiceRequest(id, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tableServiceModels ?? defaults;
      const request = await models.TableServiceRequest.findOne({
        _id: id,
        version: input.expectedVersion,
        status: { $in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'] }
      }).session(tx.session);
      if (!request) {
        if (typeof models.TableServiceRequest.findById === 'function') {
          const already = await models.TableServiceRequest.findById(id).session(tx.session);
          if (already && already.status === 'CANCELLED') {
            return already;
          }
        }
        throw new ApiError({
          code: 'SERVICE_CANCEL_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير متاح للإلغاء أو تغير'
        });
      }
      const now = context.now ?? new Date();
      request.cancelledAt = now;
      request.cancelledBy = context.actorId;
      request.cancelReason = input.reason || 'إلغاء إداري للبلاغ الخاطئ';
      await statusEvent(models, request, 'CANCELLED', context, tx, request.cancelReason);
      await record(
        'table-service.cancelled',
        request._id,
        {
          serviceRequestId: String(request._id),
          type: request.type,
          tableNumber: request.tableNumberSnapshot,
          cancelledByRole: 'ADMIN',
          cancelReason: request.cancelReason
        },
        { ...context, ...tx }
      );
      return request;
    },
    context,
    context.transactionOptions
  );
}

export async function cancelServiceRequest(guestSession, id, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tableServiceModels ?? defaults;
      const request = await models.TableServiceRequest.findOne({
        _id: id,
        guestSessionId: guestSession._id,
        version: input.expectedVersion,
        status: { $in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'] }
      }).session(tx.session);
      if (!request)
        throw new ApiError({
          code: 'SERVICE_CANCEL_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير متاح للإلغاء أو تغير'
        });
      const now = context.now ?? new Date();
      request.cancelledAt = now;
      request.cancelledBy = context.actorId;
      request.cancelReason = input.reason;
      await statusEvent(models, request, 'CANCELLED', context, tx, input.reason);
      await record(
        'table-service.cancelled',
        request._id,
        {
          serviceRequestId: String(request._id),
          type: request.type,
          tableNumber: request.tableNumberSnapshot
        },
        { ...context, ...tx }
      );
      return request;
    },
    context,
    context.transactionOptions
  );
}

export async function resolveProposalServices(proposalId, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tableServiceModels ?? defaults;
      const open = await models.TableServiceRequest.find({
        proposalId,
        status: { $in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'] }
      }).session(tx.session);
      for (const request of open) {
        request.resolutionNote = 'تم تأكيد المقترح';
        request.resultCode = 'HANDLED';
        request.handledAt = context.now ?? new Date();
        request.handledBy = context.actorId;
        // Keep the finished request traceable to the real order it produced.
        if (context.orderNumber && request.orderSnapshot)
          request.orderSnapshot.orderNumber = context.orderNumber;
        await statusEvent(models, request, 'RESOLVED', context, tx, 'تم تأكيد المقترح');
        // TSV-F18 & TSV-D05: Broadcast domain event atomically so realtime UI drops proposal cards immediately
        await record(
          'table-service.resolved',
          request._id,
          {
            serviceRequestId: String(request._id),
            type: request.type,
            tableNumber: request.tableNumberSnapshot,
            orderNumber: context.orderNumber
          },
          { ...context, ...tx }
        );
      }
      return { resolved: open.length };
    },
    context,
    context.transactionOptions
  );
}

export async function closeSessionServices(tableSessionId, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tableServiceModels ?? defaults;
      const now = context.now ?? new Date();
      const open = await models.TableServiceRequest.find({
        tableSessionId,
        status: { $in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'] }
      }).session(tx.session);
      let resolved = 0;
      let cancelled = 0;
      for (const request of open) {
        if (request.type === 'BILL_REQUEST') {
          request.resolutionNote = 'إغلاق الجلسة';
          request.resultCode = 'HANDLED';
          request.handledAt = now;
          request.handledBy = context.actorId;
          await statusEvent(models, request, 'RESOLVED', context, tx, 'إغلاق الجلسة');
          // TSV-D04: Enqueue domain event on Outbox for realtime admin sync on session close
          await record(
            'table-service.resolved',
            request._id,
            {
              serviceRequestId: String(request._id),
              type: request.type,
              tableNumber: request.tableNumberSnapshot
            },
            { ...context, ...tx }
          );
          resolved += 1;
        } else {
          request.cancelledAt = now;
          request.cancelledBy = context.actorId;
          request.cancelReason = 'إغلاق الجلسة';
          await statusEvent(models, request, 'CANCELLED', context, tx, 'إغلاق الجلسة');
          // TSV-D04: Enqueue domain event on Outbox for realtime admin sync on session close
          await record(
            'table-service.cancelled',
            request._id,
            {
              serviceRequestId: String(request._id),
              type: request.type,
              tableNumber: request.tableNumberSnapshot
            },
            { ...context, ...tx }
          );
          cancelled += 1;
        }
      }
      return { resolved, cancelled };
    },
    context,
    context.transactionOptions
  );
}

export async function rebuildServiceProjections(filter = {}, context = {}) {
  const models = context.tableServiceModels ?? defaults;
  const requests = await models.TableServiceRequest.find(filter).lean();
  let checked = 0;
  const ops = [];
  for (const req of requests) {
    checked++;
    if (req.status === 'RESOLVED' && req.handledAt && req.requestedAt && typeof req.responseDurationSeconds !== 'number') {
      const dur = Math.max(0, Math.round((new Date(req.handledAt).getTime() - new Date(req.requestedAt).getTime()) / 1000));
      ops.push({ updateOne: { filter: { _id: req._id }, update: { $set: { responseDurationSeconds: dur } } } });
    }
  }
  // TSV-C13: one bulk round-trip instead of N sequential updates
  if (ops.length) {
    if (typeof models.TableServiceRequest.bulkWrite === 'function') {
      await models.TableServiceRequest.bulkWrite(ops, { ordered: false });
    } else {
      for (const op of ops) {
        await models.TableServiceRequest.updateOne(op.updateOne.filter, op.updateOne.update);
      }
    }
  }
  return { checked, healed: ops.length };
}

export async function getTableServicesStats(filter = {}, context = {}) {
  const models = context.tableServiceModels ?? defaults;
  const openCount = await models.TableServiceRequest.countDocuments({
    ...filter,
    status: { $in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'] }
  });
  const resolvedCount = await models.TableServiceRequest.countDocuments({
    ...filter,
    status: 'RESOLVED'
  });
  const cancelledCount = await models.TableServiceRequest.countDocuments({
    ...filter,
    status: 'CANCELLED'
  });
  return {
    openCount,
    resolvedCount,
    cancelledCount,
    totalCount: openCount + resolvedCount + cancelledCount
  };
}
