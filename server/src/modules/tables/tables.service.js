import mongoose from 'mongoose';
import { add, compare, toApiString } from '../../platform/database/decimal.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { runInTransaction, executeWithOCCRetry } from '../../platform/database/transaction.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { ApiError } from '../../platform/http/api-error.js';
import { OutboxEvent } from '../../platform/events/outbox-event.model.js';
import {
  appendOrderItems,
  cancelOrderItem,
  cancelWholeOrder,
  completeOrderForSession,
  confirmNewOrder
} from '../orders/order.public-service.js';
import { collectCash, collectCard } from '../payments/payment.public-service.js';
import { finalizeInvoice } from '../invoices/invoice.public-service.js';
import { Table, TableSession } from './tables.models.js';

export async function runWithOccRetry(fn, options = {}) {
  return executeWithOCCRetry(fn, { maxRetries: 3, initialDelayMs: 25, ...options });
}

const defaults = { Table, TableSession };
const orderDefaults = {
  get Order() {
    return mongoose.models.Order;
  },
  get OrderStatusEvent() {
    return mongoose.models.OrderStatusEvent;
  }
};
const ZERO = '0';
const DEFAULT_TABLE_COUNT = 20;

export function getTargetTableCount(context = {}) {
  const envVal = Number(process.env.APP_TABLE_COUNT);
  return context.tableCount ?? (!Number.isNaN(envVal) && envVal > 0 ? envVal : DEFAULT_TABLE_COUNT);
}

async function nextSessionSequence(session, context, tx) {
  const model = context.outboxModel ?? OutboxEvent;
  if (typeof model?.find !== 'function') {
    return (session.eventSequence ?? 0) + 1;
  }
  const last = await model
    .find({ aggregateType: 'TableSession', aggregateId: String(session._id) })
    .sort({ sequence: -1 })
    .limit(1)
    .session(tx.session)
    .lean();
  return Math.max(session.eventSequence ?? 0, last[0]?.sequence ?? 0) + 1;
}

async function record(kind, sessionId, payload, context) {
  await writeAudit(
    {
      eventType: kind.toUpperCase().replaceAll('.', '_').replaceAll('-', '_'),
      category: 'BUSINESS',
      module: 'tables',
      action: kind,
      actor: { type: context.actorType, id: context.actorId },
      entity: { type: 'TableSession', id: sessionId },
      result: 'SUCCESS',
      severity: 'INFO',
      metadataSafe: payload,
      requestId: context.requestId
    },
    context
  );
  await enqueueDomainEvent(
    {
      aggregateType: 'TableSession',
      aggregateId: String(sessionId),
      eventType: kind,
      payload,
      sequence: payload.sequence ?? 1
    },
    context
  );
  const realtimeEmitter = context.realtime?.emit ?? context.io?.emit ?? context.eventBus?.publish;
  if (typeof realtimeEmitter === 'function') {
    try {
      realtimeEmitter.call(context.realtime ?? context.io ?? context.eventBus, kind, {
        aggregateType: 'TableSession',
        aggregateId: String(sessionId),
        eventType: kind,
        payload,
        occurredAt: new Date()
      });
    } catch {
      // Non-blocking in-memory fanout
    }
  }
}

async function recordTableEvent(kind, tableId, payload, context) {
  let sequence = payload.sequence;
  if (sequence == null) {
    try {
      sequence = await nextSequence(`table-event:${tableId}`, context);
    } catch {
      sequence = 1;
    }
  }
  await writeAudit(
    {
      eventType: kind.toUpperCase().replaceAll('.', '_').replaceAll('-', '_'),
      category: 'BUSINESS',
      module: 'tables',
      action: kind,
      actor: { type: context.actorType, id: context.actorId },
      entity: { type: 'Table', id: tableId },
      result: 'SUCCESS',
      severity: 'INFO',
      metadataSafe: { ...payload, sequence },
      requestId: context.requestId
    },
    context
  );
  await enqueueDomainEvent(
    {
      aggregateType: 'Table',
      aggregateId: String(tableId),
      eventType: kind,
      payload: { ...payload, sequence },
      sequence
    },
    context
  );
  const realtimeEmitter = context.realtime?.emit ?? context.io?.emit ?? context.eventBus?.publish;
  if (typeof realtimeEmitter === 'function') {
    try {
      realtimeEmitter.call(context.realtime ?? context.io ?? context.eventBus, kind, {
        aggregateType: 'Table',
        aggregateId: String(tableId),
        eventType: kind,
        payload,
        occurredAt: new Date()
      });
    } catch {
      // Non-blocking in-memory fanout
    }
  }
}

export async function ensureDefaultTables(context = {}) {
  const models = context.tablesModels ?? defaults;
  const targetCount = getTargetTableCount(context);
  if (typeof models.Table.countDocuments === 'function') {
    const existingCount = await models.Table.countDocuments();
    if (existingCount >= targetCount) {
      return { ensured: existingCount, created: 0 };
    }
  }

  return runWithOccRetry(
    async () => {
      return runInTransaction(
        async (tx) => {
          const operations = Array.from({ length: targetCount }, (_, index) => ({
            updateOne: {
              filter: { tableNumber: index + 1 },
              update: {
                $setOnInsert: {
                  tableNumber: index + 1,
                  capacity: 4,
                  section: 'MAIN',
                  locationZone: 'MAIN',
                  outOfService: false,
                  isReserved: false
                }
              },
              upsert: true
            }
          }));
          const result = await models.Table.bulkWrite(operations, {
            session: tx.session,
            ordered: context.bulkOrdered ?? true
          });
          return { ensured: targetCount, created: result.upsertedCount ?? 0 };
        },
        context,
        { ...context.transactionOptions, retryDuplicateKeys: true, retryOnOCC: true }
      );
    },
    { maxRetries: 3, initialDelayMs: 40 }
  );
}

export async function setTableStatus(tableId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tablesModels ?? defaults;
      const table = await models.Table.findOne({
        _id: tableId,
        version: input.expectedVersion
      }).session(tx.session);
      if (!table)
        throw new ApiError({
          code: 'TABLE_VERSION_CONFLICT',
          status: 409,
          messageAr: 'الطاولة غير موجودة أو تغيرت'
        });
      table.outOfService = input.outOfService;
      table.outOfServiceReason = input.outOfService ? input.reason : undefined;
      await table.save({ session: tx.session });
      await recordTableEvent(
        'table.status-updated',
        table._id,
        {
          tableId: String(table._id),
          tableNumber: table.tableNumber,
          outOfService: table.outOfService
        },
        { ...context, ...tx }
      );
      return table;
    },
    context,
    context.transactionOptions
  );
}

export async function reserveTable(tableId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tablesModels ?? defaults;
      const table = await models.Table.findOne({
        _id: tableId,
        version: input.expectedVersion
      }).session(tx.session);
      if (!table)
        throw new ApiError({
          code: 'TABLE_VERSION_CONFLICT',
          status: 409,
          messageAr: 'الطاولة غير موجودة أو تغيرت'
        });
      if (table.outOfService)
        throw new ApiError({
          code: 'TABLE_OUT_OF_SERVICE',
          status: 409,
          messageAr: 'لا يمكن حجز طاولة خارج الخدمة'
        });
      const activeSession = await models.TableSession.findOne({
        tableId: table._id,
        status: { $in: ['OPEN', 'CLOSING'] }
      }).session(tx.session);
      if (activeSession)
        throw new ApiError({
          code: 'TABLE_ALREADY_OCCUPIED',
          status: 409,
          messageAr: 'الطاولة مشغولة بجلسة نشطة ولا يمكن حجزها'
        });

      table.isReserved = true;
      table.reservedFor = input.customerName;
      table.reservedUntil = input.reservedUntil
        ? new Date(input.reservedUntil)
        : input.reservedAt
          ? new Date(input.reservedAt)
          : undefined;
      table.reservationNotes = input.notes;
      table.reservationDetails = {
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        guestCount: input.guestCount ?? 2,
        reservedAt: new Date(input.reservedAt),
        notes: input.notes
      };
      await table.save({ session: tx.session });
      await recordTableEvent(
        'table.reserved',
        table._id,
        {
          tableId: String(table._id),
          tableNumber: table.tableNumber,
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          reservedAt: input.reservedAt
        },
        { ...context, ...tx }
      );
      return table;
    },
    context,
    context.transactionOptions
  );
}

export async function releaseTableReservation(tableId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tablesModels ?? defaults;
      const table = await models.Table.findOne({
        _id: tableId,
        version: input.expectedVersion
      }).session(tx.session);
      if (!table)
        throw new ApiError({
          code: 'TABLE_VERSION_CONFLICT',
          status: 409,
          messageAr: 'الطاولة غير موجودة أو تغيرت'
        });

      table.isReserved = false;
      table.reservedFor = undefined;
      table.reservedUntil = undefined;
      table.reservationNotes = undefined;
      table.reservationDetails = undefined;
      await table.save({ session: tx.session });
      await recordTableEvent(
        'table.reservation-released',
        table._id,
        {
          tableId: String(table._id),
          tableNumber: table.tableNumber
        },
        { ...context, ...tx }
      );
      return table;
    },
    context,
    context.transactionOptions
  );
}

export async function openTableOrder(tableId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tablesModels ?? defaults;
      const table = await models.Table.findOne({
        _id: tableId,
        version: input.expectedTableVersion
      }).session(tx.session);
      if (!table)
        throw new ApiError({
          code: 'TABLE_VERSION_CONFLICT',
          status: 409,
          messageAr: 'الطاولة غير موجودة أو تغيرت'
        });
      if (table.outOfService)
        throw new ApiError({
          code: 'TABLE_OUT_OF_SERVICE',
          status: 409,
          messageAr: 'الطاولة خارج الخدمة'
        });
      const occupied = await models.TableSession.findOne({
        tableId: table._id,
        status: { $in: ['OPEN', 'CLOSING'] }
      }).session(tx.session);
      if (occupied)
        throw new ApiError({
          code: 'TABLE_ALREADY_OCCUPIED',
          status: 409,
          messageAr: 'الطاولة مشغولة بجلسة نشطة'
        });

      if (table.isReserved) {
        table.isReserved = false;
        table.reservedFor = undefined;
        table.reservedUntil = undefined;
        table.reservationNotes = undefined;
        table.reservationDetails = undefined;
        await table.save({ session: tx.session });
      }

      const sequence = await nextSequence('table-session', { ...context, ...tx });
      const guestCount = input.guestCount ?? 1;
      const customerPhone = input.customerPhone || '0000000000';
      const customerName = input.customerName || 'ضيف صالة';

      let session;
      try {
        [session] = await models.TableSession.create(
          [
            {
              sessionNumber: `TS-${String(sequence).padStart(8, '0')}`,
              tableId: table._id,
              tableNumber: table.tableNumber,
              guestCount,
              actualGuestCount: input.actualGuestCount ?? guestCount,
              customerId: input.customerId,
              customerPhone,
              openedBy: context.actorId,
              operationRequestId: context.operationRequestId
            }
          ],
          { session: tx.session }
        );
      } catch (sessionErr) {
        if (sessionErr?.code === 11000) {
          throw new ApiError({
            code: 'TABLE_ALREADY_OCCUPIED',
            status: 409,
            messageAr: 'الطاولة مشغولة بجلسة نشطة'
          });
        }
        throw sessionErr;
      }

      const confirm = context.tablesOrderModule?.confirm ?? confirmNewOrder;
      const customerPayload = {
        name: customerName,
        phone: customerPhone,
        ...(input.customerId ? { id: String(input.customerId) } : {})
      };
      const confirmed = await confirm(
        {
          fulfillmentType: 'DINE_IN',
          customerId: input.customerId,
          customer: customerPayload,
          items: input.items,
          channel: 'TABLE',
          tableSessionId: session._id,
          tableNumber: String(table.tableNumber)
        },
        { ...context, ...tx }
      );
      session.activeOrderId = confirmed.order._id;
      session.eventSequence = await nextSessionSequence(session, { ...context, ...tx }, tx);
      await session.save({ session: tx.session });
      await record(
        'table-session.opened',
        session._id,
        {
          sessionId: String(session._id),
          tableNumber: table.tableNumber,
          orderId: String(confirmed.order._id),
          guestCount,
          sequence: session.eventSequence
        },
        { ...context, ...tx }
      );
      return {
        table,
        session,
        order: confirmed.order,
        items: confirmed.items,
        totals: confirmed.totals
      };
    },
    context,
    context.transactionOptions
  );
}

export async function addSessionItems(sessionId, input, context = {}) {
  return runWithOccRetry(
    async (attempt) => {
      return runInTransaction(
        async (tx) => {
          const models = context.tablesModels ?? defaults;
          const query = {
            _id: sessionId,
            status: { $in: ['OPEN', 'CLOSING'] }
          };
          if (input.expectedSessionVersion !== undefined && attempt === 0) {
            query.version = input.expectedSessionVersion;
          }
          const session = await models.TableSession.findOne(query).session(tx.session);
          if (!session || !session.activeOrderId)
            throw new ApiError({
              code: 'SESSION_ITEMS_CONFLICT',
              status: 409,
              messageAr: 'الجلسة غير متاحة للإضافة أو تغيرت',
              retryable: true
            });
          const append = context.tablesOrderModule?.append ?? appendOrderItems;
          const result = await append(
            session.activeOrderId,
            {
              items: input.items,
              expectedVersion: attempt === 0 ? input.expectedOrderVersion : undefined,
              roundNumber: input.roundNumber
            },
            { ...context, ...tx }
          );
          session.eventSequence = await nextSessionSequence(session, { ...context, ...tx }, tx);
          await session.save({ session: tx.session });
          await record(
            'table-session.items-added',
            session._id,
            {
              sessionId: String(session._id),
              tableNumber: session.tableNumber,
              orderId: String(session.activeOrderId),
              sequence: session.eventSequence
            },
            { ...context, ...tx }
          );
          return { session, ...result };
        },
        context,
        { ...context.transactionOptions, retryOnOCC: true }
      );
    },
    { maxRetries: context.maxOccRetries ?? 3 }
  );
}

export async function voidTableOrderItem(sessionId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tablesModels ?? defaults;
      const session = await models.TableSession.findOne({
        _id: sessionId,
        version: input.expectedSessionVersion,
        status: { $in: ['OPEN', 'CLOSING'] }
      }).session(tx.session);
      if (!session || !session.activeOrderId)
        throw new ApiError({
          code: 'SESSION_VOID_CONFLICT',
          status: 409,
          messageAr: 'الجلسة غير متاحة لإلغاء الصنف'
        });
      let result;
      if (context.tablesOrderModule?.cancelItem) {
        result = await context.tablesOrderModule.cancelItem(
          session.activeOrderId,
          {
            orderItemId: input.orderItemId,
            reason: input.reason,
            expectedVersion: input.expectedOrderVersion
          },
          { ...context, ...tx }
        );
      } else {
        const orderItemModel = mongoose.models.OrderItem;
        const targetItem = orderItemModel
          ? await orderItemModel
              .findOne({ _id: input.orderItemId, orderId: session.activeOrderId })
              .select({ version: 1 })
              .session(tx.session)
          : null;
        result = await cancelOrderItem(
          session.activeOrderId,
          input.orderItemId,
          {
            reason: input.reason,
            expectedOrderVersion: input.expectedOrderVersion,
            expectedItemVersion: input.expectedItemVersion ?? targetItem?.version ?? 0
          },
          { ...context, ...tx }
        );
      }
      session.eventSequence = await nextSessionSequence(session, { ...context, ...tx }, tx);
      await session.save({ session: tx.session });
      await record(
        'table-session.item-voided',
        session._id,
        {
          sessionId: String(session._id),
          tableNumber: session.tableNumber,
          orderId: String(session.activeOrderId),
          orderItemId: String(input.orderItemId),
          reason: input.reason,
          sequence: session.eventSequence
        },
        { ...context, ...tx }
      );
      return { session, ...result };
    },
    context,
    context.transactionOptions
  );
}

export async function transferTableSession(sessionId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tablesModels ?? defaults;
      const session = await models.TableSession.findOne({
        _id: sessionId,
        version: input.expectedSessionVersion,
        status: { $in: ['OPEN', 'CLOSING'] }
      }).session(tx.session);
      if (!session)
        throw new ApiError({
          code: 'SESSION_TRANSFER_CONFLICT',
          status: 409,
          messageAr: 'الجلسة غير متاحة للنقل أو تغيرت'
        });
      const targetTable = await models.Table.findById(input.targetTableId).session(tx.session);
      if (!targetTable)
        throw new ApiError({
          code: 'TABLE_NOT_FOUND',
          status: 404,
          messageAr: 'طاولة الوجهة غير موجودة'
        });
      if (targetTable.outOfService)
        throw new ApiError({
          code: 'TABLE_OUT_OF_SERVICE',
          status: 409,
          messageAr: 'طاولة الوجهة خارج الخدمة'
        });
      const targetOccupied = await models.TableSession.findOne({
        tableId: targetTable._id,
        status: { $in: ['OPEN', 'CLOSING'] }
      }).session(tx.session);
      if (targetOccupied)
        throw new ApiError({
          code: 'TABLE_ALREADY_OCCUPIED',
          status: 409,
          messageAr: 'طاولة الوجهة مشغولة بجلسة نشطة'
        });

      if (targetTable.isReserved) {
        targetTable.isReserved = false;
        targetTable.reservationDetails = undefined;
        await targetTable.save({ session: tx.session });
      }

      const fromTableId = session.tableId;
      const fromTableNumber = session.tableNumber;
      session.transferredFromTableId = fromTableId;
      session.tableId = targetTable._id;
      session.tableNumber = targetTable.tableNumber;
      session.transferredAt = context.now ?? new Date();
      session.transferHistory = session.transferHistory ?? [];
      session.transferHistory.push({
        fromTableId,
        toTableId: targetTable._id,
        transferredAt: session.transferredAt,
        reason: input.reason
      });
      session.eventSequence = await nextSessionSequence(session, { ...context, ...tx }, tx);
      await session.save({ session: tx.session });

      if (session.activeOrderId) {
        const orderModels = context.tablesOrderModels ?? orderDefaults;
        if (typeof orderModels.Order?.findById === 'function') {
          const currentOrder = await orderModels.Order.findById(session.activeOrderId).session(tx.session);
          if (currentOrder) {
            currentOrder.tableNumber = String(targetTable.tableNumber);
            if (typeof currentOrder.save === 'function') {
              await currentOrder.save({ session: tx.session });
            }
          }
        }
      }

      await record(
        'table-session.transferred',
        session._id,
        {
          sessionId: String(session._id),
          fromTableId: String(fromTableId),
          toTableId: String(targetTable._id),
          fromTableNumber,
          toTableNumber: targetTable.tableNumber,
          tableNumber: targetTable.tableNumber,
          sequence: session.eventSequence
        },
        { ...context, ...tx }
      );
      return { session, targetTable };
    },
    context,
    context.transactionOptions
  );
}

export async function cancelTableSession(sessionId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tablesModels ?? defaults;
      const session = await models.TableSession.findOne({
        _id: sessionId,
        version: input.expectedVersion,
        status: { $in: ['OPEN', 'CLOSING'] }
      }).session(tx.session);
      if (!session || !session.activeOrderId)
        throw new ApiError({
          code: 'SESSION_CANCEL_CONFLICT',
          status: 409,
          messageAr: 'الجلسة غير متاحة للإلغاء أو تغيرت'
        });
      const cancel = context.tablesOrderModule?.cancelWhole ?? cancelWholeOrder;
      const orderModels = context.tablesOrderModels ?? orderDefaults;
      const order = await orderModels.Order.findById(session.activeOrderId).session(tx.session);
      const cancelled = await cancel(
        session.activeOrderId,
        { reason: input.reason, expectedVersion: order ? order.version : 0 },
        { ...context, ...tx }
      );
      session.status = 'CANCELLED';
      session.cancelReason = input.reason;
      session.closedAt = context.now ?? new Date();
      session.closedBy = context.actorId;
      session.turnoverDurationMinutes = session.openedAt
        ? Math.max(0, Math.round((session.closedAt.getTime() - new Date(session.openedAt).getTime()) / (1000 * 60)))
        : 0;
      session.eventSequence = await nextSessionSequence(session, { ...context, ...tx }, tx);
      await session.save({ session: tx.session });
      const closeServices = context.tableServicesPort?.closeSessionServices;
      if (closeServices) await closeServices(session._id, { ...context, ...tx });
      await record(
        'table-session.cancelled',
        session._id,
        {
          sessionId: String(session._id),
          tableNumber: session.tableNumber,
          orderId: session.activeOrderId ? String(session.activeOrderId) : undefined,
          reason: input.reason,
          sequence: session.eventSequence
        },
        { ...context, ...tx }
      );
      return { session, order: cancelled.order };
    },
    context,
    context.transactionOptions
  );
}

export async function closeTableSession(sessionId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tablesModels ?? defaults;
      const orderModels = context.tablesOrderModels ?? orderDefaults;
      const session = await models.TableSession.findOne({
        _id: sessionId,
        version: input.expectedVersion,
        status: { $in: ['OPEN', 'CLOSING'] }
      }).session(tx.session);
      if (!session || !session.activeOrderId)
        throw new ApiError({
          code: 'SESSION_CLOSE_CONFLICT',
          status: 409,
          messageAr: 'الجلسة غير متاحة للإغلاق أو تغيرت'
        });

      const allowedCloseStatuses = ['READY', 'DELIVERED', 'COMPLETED', 'CONFIRMED', 'PREPARING'];
      const order = await orderModels.Order.findOne({
        _id: session.activeOrderId,
        fulfillmentType: 'DINE_IN',
        status: { $in: allowedCloseStatuses }
      }).session(tx.session);
      if (!order)
        throw new ApiError({
          code: 'SESSION_CLOSE_CONFLICT',
          status: 409,
          messageAr: 'طلب الجلسة غير جاهز للإغلاق'
        });

      let payment = null,
        drawerTransaction = null,
        payments = [],
        drawerTransactions = [];

      const balanceDueStr = order.balanceDue != null ? toApiString(order.balanceDue) : '0';
      if (compare(balanceDueStr, ZERO) > 0) {
        if (!input.payment)
          throw new ApiError({
            code: 'ORDER_PAYMENT_REQUIRED',
            status: 409,
            messageAr: 'يوجد مبلغ متبق على طلب الجلسة'
          });

        const collect =
          (input.payment.method === 'CARD'
            ? context.tablesPaymentsPort?.collectCard
            : context.tablesPaymentsPort?.collectCash) ??
          context.tablesPaymentsPort?.collect ??
          (input.payment.method === 'CARD' ? collectCard : collectCash);

        if (input.payment.method === 'SPLIT' && Array.isArray(input.payment.splits)) {
          const totalSplit = input.payment.splits.reduce(
            (acc, s) => add(acc, s.amount || '0'),
            ZERO
          );
          if (compare(toApiString(totalSplit), balanceDueStr) < 0) {
            throw new ApiError({
              code: 'PAYMENT_SPLIT_INSUFFICIENT',
              status: 422,
              messageAr: 'مجموع مبالغ التقسيم أقل من المبلغ المستحق على الطلب'
            });
          }
          let currentOrderVersion = order.version ?? 0;
          for (const split of input.payment.splits) {
            const collector =
              (split.method === 'CARD'
                ? context.tablesPaymentsPort?.collectCard
                : context.tablesPaymentsPort?.collectCash) ??
              context.tablesPaymentsPort?.collect ??
              (split.method === 'CARD' ? collectCard : collectCash);
            const collected = await collector(
              order._id,
              {
                method: split.method,
                collectionMode: 'DIRECT',
                amount: String(split.amount),
                expectedOrderVersion: currentOrderVersion
              },
              { ...context, ...tx, operationRequestId: undefined }
            );
            payments.push(collected.payment);
            if (collected.drawerTransaction) drawerTransactions.push(collected.drawerTransaction);
            currentOrderVersion = collected.order?.version ?? currentOrderVersion + 1;
          }
          payment = payments[0];
          drawerTransaction = drawerTransactions[0];
        } else {
          const collected = await collect(
            order._id,
            {
              method: input.payment.method || 'CASH',
              collectionMode: 'DIRECT',
              amount: String(input.payment.amount || balanceDueStr),
              expectedOrderVersion: order.version
            },
            { ...context, ...tx }
          );
          payment = collected.payment;
          drawerTransaction = collected.drawerTransaction;
          payments.push(payment);
          if (drawerTransaction) drawerTransactions.push(drawerTransaction);
        }
      }

      const finalize = context.tablesInvoicesPort?.finalize ?? finalizeInvoice;
      const { invoice } = await finalize(order._id, { ...context, ...tx });

      let current = null;
      if (context.tablesOrderModule?.completeOrder) {
        current = await context.tablesOrderModule.completeOrder(order._id, { ...context, ...tx });
      } else if (typeof orderModels.Order?.findById === 'function') {
        current = await orderModels.Order.findById(order._id).session(tx.session);
        if (current) {
          current.eventSequence = (current.eventSequence ?? 0) + 1;
          if (orderModels.OrderStatusEvent && typeof orderModels.OrderStatusEvent.create === 'function') {
            await orderModels.OrderStatusEvent.create(
              [
                {
                  orderId: current._id,
                  fromStatus: order.status ?? 'READY',
                  toStatus: 'COMPLETED',
                  reasonCode: 'TABLE_SESSION_CLOSED',
                  actorType: context.actorType,
                  actorId: context.actorId,
                  sequence: current.eventSequence,
                  requestId: context.requestId
                }
              ],
              { session: tx.session }
            );
          }
          current.status = 'COMPLETED';
          if (typeof current.save === 'function') {
            await current.save({ session: tx.session });
          }
        }
      } else {
        current = await completeOrderForSession(order._id, { ...context, ...tx });
      }
      if (!current) current = order;

      session.status = 'CLOSED';
      session.closedAt = context.now ?? new Date();
      session.closedBy = context.actorId;
      session.turnoverDurationMinutes = session.openedAt
        ? Math.max(0, Math.round((session.closedAt.getTime() - new Date(session.openedAt).getTime()) / (1000 * 60)))
        : 0;
      session.eventSequence = await nextSessionSequence(session, { ...context, ...tx }, tx);
      await session.save({ session: tx.session });

      const table = await models.Table.findById(session.tableId).session(tx.session);
      const closeServices = context.tableServicesPort?.closeSessionServices;
      if (closeServices) await closeServices(session._id, { ...context, ...tx });

      await record(
        'table-session.closed',
        session._id,
        {
          sessionId: String(session._id),
          tableNumber: session.tableNumber,
          orderId: String(order._id),
          sequence: session.eventSequence
        },
        { ...context, ...tx }
      );

      return {
        table,
        session,
        order: current,
        payment,
        payments,
        drawerTransaction,
        drawerTransactions,
        invoice
      };
    },
    context,
    context.transactionOptions
  );
}

export async function closeSessionForOrder(orderId, input, baseContext = {}) {
  return runInTransaction(
    async (tx) => {
      const context = { ...baseContext, ...tx };
      const models = context.tablesModels ?? defaults;
      const session = await models.TableSession.findOne({
        activeOrderId: orderId,
        status: { $in: ['OPEN', 'CLOSING'] }
      }).session(context.session);
      if (!session)
        throw new ApiError({
          code: 'TABLE_PORT_UNAVAILABLE',
          status: 503,
          messageAr: 'لا توجد جلسة نشطة لهذا الطلب'
        });
      return closeTableSession(
        session._id,
        { payment: input.payment, expectedVersion: session.version },
        context
      );
    },
    baseContext,
    baseContext.transactionOptions
  );
}

export async function reopenTableSession(sessionId, input = {}, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.tablesModels ?? defaults;
      const query = { _id: sessionId, status: 'CLOSING' };
      if (input.expectedVersion !== undefined) query.version = input.expectedVersion;
      const session = await models.TableSession.findOne(query).session(tx.session);
      if (!session)
        throw new ApiError({
          code: 'SESSION_REOPEN_CONFLICT',
          status: 409,
          messageAr: 'الجلسة غير متاحة لإعادة الفتح أو تغيرت'
        });
      session.status = 'OPEN';
      session.eventSequence = await nextSessionSequence(session, { ...context, ...tx }, tx);
      await session.save({ session: tx.session });
      await record(
        'table-session.reopened',
        session._id,
        {
          sessionId: String(session._id),
          tableNumber: session.tableNumber,
          sequence: session.eventSequence
        },
        { ...context, ...tx }
      );
      return { session };
    },
    context,
    context.transactionOptions
  );
}

// DRW-13 / DRW-C13: Pre-Close guard query for occupied dining tables
export async function hasActiveOccupiedTables(context = {}) {
  const models = context.tablesModels ?? defaults;
  if (!models?.TableSession?.exists) return false;
  const session = context.session ?? context.tx?.session;
  const query = {
    status: { $in: ['OPEN', 'CLOSING', 'ACTIVE'] }
  };
  const q = models.TableSession.exists(query);
  return Boolean(session && typeof q?.session === 'function' ? await q.session(session) : await q);
}

/**
 * PRP-S03: Hexagonal boundary resolver for table numbers.
 * Resolves table numbers for orders without raw model leakage into KDS/Preparation.
 */
export async function resolveTableNumbersForOrders(orders = [], context = {}) {
  const tableModels = context.tableModels ?? context.tablesModels ?? defaults;
  const guestModel =
    context.tableModels?.TableGuestSession ??
    context.guestModels?.TableGuestSession ??
    null;
  const sessionIds = orders.map((order) => order.tableSessionId).filter(Boolean);
  const guestIds = orders.map((order) => order.tableGuestSessionId).filter(Boolean);

  const [sessions, guests] = await Promise.all([
    sessionIds.length && tableModels.TableSession?.find
      ? tableModels.TableSession.find({ _id: { $in: sessionIds } })
          .select({ tableNumber: 1 })
          .lean()
      : [],
    guestIds.length && guestModel?.find
      ? guestModel.find({ _id: { $in: guestIds } })
          .select({ tableNumber: 1 })
          .lean()
      : []
  ]);

  const bySession = new Map(sessions.map((row) => [String(row._id), row.tableNumber]));
  const byGuest = new Map(guests.map((row) => [String(row._id), row.tableNumber]));

  return (order) =>
    bySession.get(String(order.tableSessionId)) ??
    byGuest.get(String(order.tableGuestSessionId)) ??
    null;
}

export async function autoReleaseNoShowReservations(context = {}) {
  const models = context.tablesModels ?? defaults;
  const now = context.now ?? new Date();
  const gracePeriodMinutes = context.gracePeriodMinutes ?? 15;
  const cutoff = new Date(now.getTime() - gracePeriodMinutes * 60 * 1000);

  if (!models.Table?.find) return { releasedCount: 0, tables: [] };

  const staleReservedTables = await models.Table.find({
    isReserved: true,
    $or: [
      { reservedUntil: { $exists: true, $lt: now } },
      { 'reservationDetails.reservedAt': { $exists: true, $lt: cutoff } }
    ]
  });

  const released = [];
  for (const table of staleReservedTables) {
    table.isReserved = false;
    table.reservedFor = undefined;
    table.reservedUntil = undefined;
    table.reservationNotes = undefined;
    table.reservationDetails = undefined;
    await table.save();
    await recordTableEvent(
      'table.reservation-auto-released',
      table._id,
      {
        tableId: String(table._id),
        tableNumber: table.tableNumber,
        reason: 'NO_SHOW_EXPIRED'
      },
      { ...context, requireTransaction: false }
    );
    released.push(table);
  }
  return { releasedCount: released.length, tables: released };
}


