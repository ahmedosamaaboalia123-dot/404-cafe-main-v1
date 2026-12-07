import crypto from 'node:crypto';
import {
  add,
  compare,
  divide,
  multiply,
  roundMoney,
  subtract,
  toApiString,
  toDecimal128
} from '../../platform/database/decimal.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { ApiError } from '../../platform/http/api-error.js';
import { allocateRecipeRequirements, restoreAllocations } from '../inventory/inventory.public-service.js';
import { collectCard, collectCash, refundOrderPayments } from '../payments/payment.service.js';
import { finalizeInvoice } from '../invoices/invoice.service.js';
import { Order, OrderItem, OrderItemStatusEvent, OrderStatusEvent } from './order.models.js';
import {
  calculateBalanceDue,
  calculateOrderTotals,
  priceOrderItems
} from './order-pricing.service.js';

const defaults = { Order, OrderItem, OrderStatusEvent, OrderItemStatusEvent };
const ZERO = '0';

async function record(kind, orderId, payload, context) {
  const aggregateType = payload.aggregateType || 'Order';
  await writeAudit(
    {
      eventType: kind.toUpperCase().replaceAll('.', '_').replaceAll('-', '_'),
      category: 'BUSINESS',
      module: 'orders',
      action: kind,
      actor: { type: context.actorType, id: context.actorId },
      entity: { type: aggregateType, id: orderId },
      result: 'SUCCESS',
      severity: 'INFO',
      metadataSafe: payload,
      requestId: context.requestId
    },
    context
  );
  await enqueueDomainEvent(
    {
      aggregateType,
      aggregateId: String(orderId),
      eventType: kind,
      payload,
      sequence: payload.sequence
    },
    context
  );
}

function progressOf(items) {
  const active = items.filter((item) => item.status !== 'CANCELLED');
  return {
    ready: active.filter((item) => item.status === 'READY').length,
    total: active.length
  };
}

function paymentProjection(order) {
  const paid = toApiString(order.paidAmount ?? ZERO);
  const refunded = toApiString(order.refundedAmount ?? ZERO);
  const net = subtract(paid, refunded);
  const due = toApiString(subtract(toApiString(order.total), net));
  let paymentStatus = 'PENDING';
  if (compare(refunded, ZERO) > 0)
    paymentStatus = compare(net, ZERO) <= 0 ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
  else if (compare(paid, ZERO) > 0)
    paymentStatus = compare(due, ZERO) <= 0 ? 'SETTLED' : 'COLLECTED';
  return { paid, refunded, due, paymentStatus };
}

async function statusEvent(models, order, toStatus, reasonCode, context, tx) {
  order.eventSequence += 1;
  const [event] = await models.OrderStatusEvent.create(
    [
      {
        orderId: order._id,
        fromStatus: order.status,
        toStatus,
        reasonCode,
        actorType: context.actorType,
        actorId: context.actorId,
        sequence: order.eventSequence,
        requestId: context.requestId
      }
    ],
    { session: tx.session }
  );
  order.status = toStatus;
  await order.save({ session: tx.session });
  await record(
    toStatus === 'CANCELLED'
      ? 'order.cancelled'
      : toStatus === 'COMPLETED'
        ? 'order.completed'
        : toStatus === 'READY'
          ? 'order.ready'
          : 'order.updated',
    order._id,
    {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      fromStatus: event.fromStatus,
      toStatus,
      sequence: order.eventSequence
    },
    { ...context, ...tx }
  );
  return event;
}

async function itemEvent(models, order, item, toStatus, reasonCode, context, tx) {
  order.eventSequence += 1;
  await models.OrderItemStatusEvent.create(
    [
      {
        orderId: order._id,
        orderItemId: item._id,
        fromStatus: item.status,
        toStatus,
        reasonCode,
        actorType: context.actorType,
        actorId: context.actorId,
        sequence: order.eventSequence,
        requestId: context.requestId
      }
    ],
    { session: tx.session }
  );
  item.status = toStatus;
  if (typeof item.save === 'function') {
    await item.save({ session: tx.session });
  }
  if (typeof order.save === 'function') {
    await order.save({ session: tx.session });
  }
}

async function refreshTotals(models, order, context, tx) {
  const items = await models.OrderItem.find({ orderId: order._id }).session(tx.session);
  const active = items.filter((item) => item.status !== 'CANCELLED');
  const subtotal = active.reduce((sum, item) => add(sum, item.lineSubtotal), ZERO);
  const cost = active.reduce((sum, item) => add(sum, item.actualInventoryCost), ZERO);
  const discount = active.length === 0 ? ZERO : toApiString(order.discount ?? ZERO);
  const taxRate = order.taxRateSnapshot
    ? toApiString(order.taxRateSnapshot)
    : compare(order.subtotal ?? ZERO, ZERO) > 0
      ? toApiString(divide(order.tax ?? ZERO, order.subtotal, 12))
      : String(context.businessConfig?.taxRate ?? ZERO);
  const tax = roundMoney(multiply(subtotal, taxRate));
  const deliveryFee = active.length === 0 ? ZERO : toApiString(order.deliveryFee ?? ZERO);
  const total = add(add(subtract(subtotal, discount), tax), deliveryFee);
  order.subtotal = toDecimal128(subtotal);
  order.discount = toDecimal128(discount);
  order.deliveryFee = toDecimal128(deliveryFee);
  order.taxRateSnapshot = toDecimal128(taxRate);
  order.tax = toDecimal128(tax);
  order.total = toDecimal128(total);
  order.actualInventoryCost = toDecimal128(cost);
  order.actualProfit = toDecimal128(subtract(subtract(subtotal, discount), cost));
  const projection = paymentProjection(order);
  order.balanceDue = toDecimal128(projection.due);
  order.paymentStatus = projection.paymentStatus;
  await order.save({ session: tx.session });
  return { items, active, progress: progressOf(items) };
}

async function refundOverpaymentIfNeeded(order, reason, context, tx) {
  const paid = toApiString(order.paidAmount ?? ZERO);
  const refunded = toApiString(order.refundedAmount ?? ZERO);
  const netPaid = subtract(paid, refunded);
  const total = toApiString(order.total ?? ZERO);
  if (compare(netPaid, total) <= 0) return null;
  const overpaid = toApiString(subtract(netPaid, total));
  const refundFn =
    context.paymentsPort?.refund ?? (!context.orderModels ? refundOrderPayments : null);
  if (typeof refundFn !== 'function') return null;
  const result = await refundFn(
    order._id,
    {
      amount: overpaid,
      reason,
      orderNumber: order.orderNumber,
      syncOrder: false
    },
    { ...context, ...tx }
  );
  if (result && compare(result.refundedAmount ?? ZERO, ZERO) > 0) {
    order.refundedAmount = toDecimal128(add(refunded, result.refundedAmount));
    const projection = paymentProjection(order);
    order.balanceDue = toDecimal128(projection.due);
    order.paymentStatus = projection.paymentStatus;
    await order.save({ session: tx.session });
  }
  return result;
}

export async function confirmNewOrder(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      const now = context.now ?? new Date();
      const checkBlocked = context.customersPort?.validateCustomerNotBlocked;
      if (checkBlocked && (input.customerId || input.customer?.id || input.customer?.phone)) {
        await checkBlocked(input.customerId || input.customer?.id || input.customer?.phone, {
          ...context,
          ...tx
        });
      }
      const { priced } = await priceOrderItems(input.items, input.fulfillmentType, {
        ...context,
        ...tx
      });
      const businessConfig = context.businessConfig ?? {};
      const totals = calculateOrderTotals(
        priced.map((item) => item),
        input.fulfillmentType,
        businessConfig
      );
      const sequence = await nextSequence('order', { ...context, ...tx });
      const trackingCode = crypto.randomBytes(8).toString('hex');
      const [order] = await models.Order.create(
        [
          {
            orderNumber: `ORD-${String(sequence).padStart(8, '0')}`,
            publicOrderNumber: `ORD-${String(sequence).padStart(8, '0')}`,
            trackingCode,
            barcodeValue: trackingCode,
            channel: input.channel ?? 'ADMIN',
            fulfillmentType: input.fulfillmentType,
            customerName: input.customer.name,
            customerPhone: input.customer.phone,
            customerAddress: input.customer.address,
            tableSessionId: input.tableSessionId,
            tableNumber: input.tableNumber ?? undefined,
            isRush: Boolean(input.isRush || input.priority === 'RUSH' || input.priority === 'VIP'),
            priority: input.priority ?? (input.isRush ? 'RUSH' : 'NORMAL'),
            subtotal: toDecimal128(totals.subtotal),
            discount: toDecimal128(totals.discount),
            tax: toDecimal128(totals.tax),
            taxRateSnapshot: toDecimal128(businessConfig.taxRate ?? ZERO),
            deliveryFee: toDecimal128(totals.deliveryFee),
            total: toDecimal128(totals.total),
            actualInventoryCost: toDecimal128(ZERO),
            actualProfit: toDecimal128(ZERO),
            paidAmount: toDecimal128(ZERO),
            refundedAmount: toDecimal128(ZERO),
            balanceDue: toDecimal128(totals.total),
            costCompleteness: priced.some((item) => item.hasAddons) ? 'PARTIAL' : 'COMPLETE',
            customerReceiptStatus:
              input.fulfillmentType === 'DELIVERY' ? 'LOCKED' : 'NOT_APPLICABLE',
            operationRequestId: context.operationRequestId
          }
        ],
        { session: tx.session }
      );
      const allocate = context.inventoryPort?.allocate ?? allocateRecipeRequirements;
      const createdItems = [];
      const warnings = [];
      let orderCost = ZERO;
      for (const [index, pricedItem] of priced.entries()) {
        const [item] = await models.OrderItem.create(
          [
            {
              orderId: order._id,
              lineNo: index + 1,
              productId: pricedItem.input.productId,
              productSizeId: pricedItem.input.productSizeId,
              productName: pricedItem.snapshot.product.name,
              typeName: pricedItem.snapshot.type.name,
              sizeName: pricedItem.snapshot.size.name,
              unitSellingPrice: toDecimal128(pricedItem.unitSellingPrice),
              addonNames: pricedItem.snapshot.addons.map((addon) => addon.name),
              addonSellingPrice: pricedItem.snapshot.addons.length
                ? toDecimal128(
                    pricedItem.snapshot.addons.reduce((sum, addon) => add(sum, addon.price), ZERO)
                  )
                : undefined,
              recipeSnapshot: pricedItem.snapshot.recipe.map((ingredient) => ({
                materialId: ingredient.materialId,
                quantitySmall: toDecimal128(ingredient.quantitySmall),
                materialName: ingredient.materialName,
                unitName: ingredient.unitName
              })),
              quantity: pricedItem.input.quantity,
              lineSubtotal: toDecimal128(pricedItem.lineSubtotal),
              actualInventoryCost: toDecimal128(ZERO),
              actualProfit: toDecimal128(ZERO),
              notes: pricedItem.input.notes,
              operationRequestId: context.operationRequestId
            }
          ],
          { session: tx.session }
        );
        const { allocations, warnings: itemWarnings } = await allocate(
          pricedItem.requirements,
          {
            type: 'ORDER_ITEM',
            id: item._id,
            orderItemId: item._id,
            occurredOn: now,
            reason: `تأكيد الطلب ${order.orderNumber}`
          },
          { ...context, ...tx }
        );
        if (itemWarnings?.length) warnings.push(...itemWarnings);
        const itemCost = allocations.reduce(
          (sum, allocation) => add(sum, allocation.inventoryValue),
          ZERO
        );
        item.actualInventoryCost = toDecimal128(itemCost);
        item.actualProfit = toDecimal128(subtract(pricedItem.lineSubtotal, itemCost));
        item.allocationIds = allocations.map((allocation) => allocation._id);
        await item.save({ session: tx.session });
        orderCost = add(orderCost, itemCost);
        createdItems.push(item);
      }
      order.actualInventoryCost = toDecimal128(orderCost);
      order.actualProfit = toDecimal128(
        subtract(subtract(totals.subtotal, totals.discount), orderCost)
      );
      if (input.customerId || input.customer?.id) {
        order.customerId = input.customerId || input.customer.id;
      }
      const linkCustomer = context.customersPort?.upsertForOrder;
      if (
        linkCustomer &&
        input.customer?.phone &&
        input.customer.phone !== '0000000000'
      ) {
        const customer = await linkCustomer(
          {
            name: input.customer.name,
            phone: input.customer.phone,
            address: input.customer.address
          },
          { orderTotal: totals.total, orderCreatedAt: now },
          { ...context, ...tx }
        );
        if (customer?._id) {
          order.customerId = customer._id;
        }
      }
      await order.save({ session: tx.session });
      await statusEvent(models, order, 'CONFIRMED', 'ORDER_CONFIRMED', context, tx);
      return {
        order,
        items: createdItems,
        totals,
        allocationsSummary: {
          items: createdItems.length,
          cost: toApiString(orderCost)
        },
        warnings,
        tracking: {
          publicOrderNumber: order.publicOrderNumber,
          barcodeValue: order.barcodeValue
        },
        customer: {
          name: order.customerName,
          phone: order.customerPhone
        }
      };
    },
    context,
    context.transactionOptions
  );
}

export async function appendOrderItems(orderId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      const now = context.now ?? new Date();
      const order = await models.Order.findOne({
        _id: orderId,
        version: input.expectedVersion
      }).session(tx.session);
      if (!order || !['CONFIRMED', 'PREPARING', 'READY'].includes(order.status))
        throw new ApiError({
          code: 'ORDER_APPEND_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير متاح للإضافة أو تغير'
        });
      const { priced } = await priceOrderItems(input.items, order.fulfillmentType, {
        ...context,
        ...tx
      });
      const existingCount = typeof models.OrderItem.countDocuments === 'function'
        ? await models.OrderItem.countDocuments({ orderId }).session(tx.session)
        : 0;
      let lastItem = null;
      if (typeof models.OrderItem.findOne === 'function') {
        const query = models.OrderItem.findOne({ orderId });
        lastItem = typeof query.sort === 'function' ? await query.sort({ roundNumber: -1 }).session(tx.session) : await query;
      }
      const targetRound = input.roundNumber ?? ((lastItem?.roundNumber ?? 1) + 1);
      const allocate = context.inventoryPort?.allocate ?? allocateRecipeRequirements;
      const addedItems = [];
      const warnings = [];
      for (const [index, pricedItem] of priced.entries()) {
        const [item] = await models.OrderItem.create(
          [
            {
              orderId: order._id,
              lineNo: existingCount + index + 1,
              roundNumber: targetRound,
              productId: pricedItem.input.productId,
              productSizeId: pricedItem.input.productSizeId,
              productName: pricedItem.snapshot.product.name,
              typeName: pricedItem.snapshot.type.name,
              sizeName: pricedItem.snapshot.size.name,
              unitSellingPrice: toDecimal128(pricedItem.unitSellingPrice),
              addonNames: pricedItem.snapshot.addons.map((addon) => addon.name),
              addonSellingPrice: pricedItem.snapshot.addons.length
                ? toDecimal128(
                    pricedItem.snapshot.addons.reduce((sum, addon) => add(sum, addon.price), ZERO)
                  )
                : undefined,
              recipeSnapshot: pricedItem.snapshot.recipe.map((ingredient) => ({
                materialId: ingredient.materialId,
                quantitySmall: toDecimal128(ingredient.quantitySmall),
                materialName: ingredient.materialName,
                unitName: ingredient.unitName
              })),
              quantity: pricedItem.input.quantity,
              lineSubtotal: toDecimal128(pricedItem.lineSubtotal),
              actualInventoryCost: toDecimal128(ZERO),
              actualProfit: toDecimal128(ZERO),
              notes: pricedItem.input.notes,
              operationRequestId: context.operationRequestId
            }
          ],
          { session: tx.session }
        );
        const { allocations, warnings: itemWarnings } = await allocate(
          pricedItem.requirements,
          {
            type: 'ORDER_ITEM',
            id: item._id,
            orderItemId: item._id,
            occurredOn: now,
            reason: `إضافة للطلب ${order.orderNumber}`
          },
          { ...context, ...tx }
        );
        if (itemWarnings?.length) warnings.push(...itemWarnings);
        const itemCost = allocations.reduce(
          (sum, allocation) => add(sum, allocation.inventoryValue),
          ZERO
        );
        item.actualInventoryCost = toDecimal128(itemCost);
        item.actualProfit = toDecimal128(subtract(pricedItem.lineSubtotal, itemCost));
        item.allocationIds = allocations.map((allocation) => allocation._id);
        await item.save({ session: tx.session });
        addedItems.push(item);
      }
      if (priced.some((item) => item.hasAddons)) order.costCompleteness = 'PARTIAL';
      const refreshed = await refreshTotals(models, order, context, tx);
      if (order.status === 'READY')
        await statusEvent(models, order, 'PREPARING', 'ITEMS_APPENDED', context, tx);
      else {
        order.eventSequence += 1;
        await order.save({ session: tx.session });
        // PRP-F12: Notify KDS of appended items to existing preparing orders with round tracking
        await record(
          'order.updated',
          order._id,
          {
            orderId: String(order._id),
            orderNumber: order.orderNumber,
            toStatus: order.status,
            sequence: order.eventSequence,
            hasAppendedItems: true,
            appendedCount: addedItems.length,
            roundNumber: targetRound
          },
          { ...context, ...tx }
        );
        await record(
          'order.items_appended',
          order._id,
          {
            aggregateType: 'OrderItem',
            orderId: String(order._id),
            orderNumber: order.orderNumber,
            appendedCount: addedItems.length,
            roundNumber: targetRound,
            hasAppendedItems: true,
            sequence: order.eventSequence
          },
          { ...context, ...tx }
        );
      }
      return {
        order,
        addedItems,
        totals: {
          subtotal: toApiString(order.subtotal),
          total: toApiString(order.total),
          balanceDue: toApiString(order.balanceDue)
        },
        warnings,
        progress: refreshed.progress
      };
    },
    context,
    context.transactionOptions
  );
}

export async function cancelOrderItem(orderId, itemId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      const order = await models.Order.findOne({
        _id: orderId,
        version: input.expectedOrderVersion
      }).session(tx.session);
      if (!order || !['CONFIRMED', 'PREPARING', 'READY'].includes(order.status))
        throw new ApiError({
          code: 'ORDER_CANCEL_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير متاح للإلغاء أو تغير'
        });
      const item = await models.OrderItem.findOne({
        _id: itemId,
        orderId,
        version: input.expectedItemVersion,
        status: 'PREPARING'
      }).session(tx.session);
      if (!item)
        throw new ApiError({
          code: 'ORDER_ITEM_CANCEL_CONFLICT',
          status: 409,
          messageAr: 'الصنف غير متاح للإلغاء أو تغير'
        });
      const restore = context.inventoryPort?.restore ?? restoreAllocations;
      const restored = await restore(item.allocationIds ?? [], input.reason, { ...context, ...tx });
      await itemEvent(models, order, item, 'CANCELLED', 'ITEM_CANCELLED', context, tx);
      item.cancellationReason = input.reason;
      await item.save({ session: tx.session });
      // PRP-D14: Emit immediate outbox event for kitchen screen strike-through
      await record(
        'order.item_cancelled',
        order._id,
        {
          aggregateType: 'OrderItem',
          orderId: String(order._id),
          itemId: String(item._id),
          productName: item.productName,
          reason: input.reason,
          sequence: order.eventSequence
        },
        { ...context, ...tx }
      );
      const originalTotal = toApiString(order.total ?? ZERO);
      const refreshed = await refreshTotals(models, order, context, tx);
      const refundImpact = await refundOverpaymentIfNeeded(order, input.reason, context, tx);
      if (refreshed.progress.total === 0) {
        order.cancellationReason = input.reason;
        await statusEvent(models, order, 'CANCELLED', 'ALL_ITEMS_CANCELLED', context, tx);
        const closeAssignments = context.orderCasesDeliveryPort?.closeForCancelledOrder;
        if (closeAssignments)
          await closeAssignments(order._id, input.reason, { ...context, ...tx });
        const revertCustomer = context.customersPort?.revertOrderMetrics;
        if (revertCustomer && order.customerId) {
          await revertCustomer(order.customerId, originalTotal, { ...context, ...tx });
        }
      } else if (
        refreshed.progress.total > 0 &&
        refreshed.progress.ready === refreshed.progress.total &&
        order.status !== 'READY'
      ) {
        await statusEvent(models, order, 'READY', 'ALL_REMAINING_ITEMS_READY', context, tx);
      }
      return {
        order,
        item,
        restoredAllocations: restored.filter((entry) => !entry.alreadyRestored).length,
        refundImpact,
        totals: {
          subtotal: toApiString(order.subtotal),
          total: toApiString(order.total),
          balanceDue: toApiString(order.balanceDue)
        },
        progress: refreshed.progress
      };
    },
    context,
    context.transactionOptions
  );
}

/**
 * INV-F27: Atomic order item swap with recipe reallocation
 */
export async function swapOrderItem(orderId, oldItemId, newItemInput, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      const order = await models.Order.findById(orderId).session(tx.session);
      if (!order || !['CONFIRMED', 'PREPARING'].includes(order.status)) {
        throw new ApiError({
          code: 'ORDER_SWAP_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير متاح للتبديل أو تم تغييره'
        });
      }

      const oldItem = await models.OrderItem.findOne({
        _id: oldItemId,
        orderId,
        status: 'PREPARING'
      }).session(tx.session);
      if (!oldItem) {
        throw new ApiError({
          code: 'ORDER_ITEM_SWAP_CONFLICT',
          status: 409,
          messageAr: 'الصنف المراد استبداله غير متاح للتبديل'
        });
      }

      // Step 1: Restore old allocations
      const restore = context.inventoryPort?.restore ?? restoreAllocations;
      await restore(oldItem.allocationIds ?? [], 'استبدال صنف بآخر في الطلب', { ...context, ...tx });
      await itemEvent(models, order, oldItem, 'CANCELLED', 'ITEM_SWAPPED_OUT', context, tx);
      oldItem.cancellationReason = `تم الاستبدال: ${newItemInput.reason || 'بناءً على طلب العميل'}`;
      await oldItem.save({ session: tx.session });
      // PRP-D14: Emit immediate outbox event for swapped-out item cancellation
      await record(
        'order.item_cancelled',
        order._id,
        {
          aggregateType: 'OrderItem',
          orderId: String(order._id),
          itemId: String(oldItem._id),
          productName: oldItem.productName,
          reason: oldItem.cancellationReason,
          sequence: order.eventSequence
        },
        { ...context, ...tx }
      );

      // Step 2: Price and prepare the replacement item
      const { priced } = await priceOrderItems([newItemInput.item], order.fulfillmentType, {
        ...context,
        ...tx
      });
      const [pricedItem] = priced;

      // Step 3: Allocate ingredients for replacement
      const allocate = context.inventoryPort?.allocate ?? allocateRecipeRequirements;
      const requirements = pricedItem.snapshot.recipe.map((ingredient) => ({
        materialId: ingredient.materialId,
        quantitySmall: toApiString(multiply(ingredient.quantitySmall, pricedItem.input.quantity))
      }));

      const existingCountQuery = models.OrderItem.countDocuments({ orderId });
      const existingCount = typeof existingCountQuery?.session === 'function'
        ? await existingCountQuery.session(tx.session)
        : (await existingCountQuery) || 0;
      const [newItem] = await models.OrderItem.create(
        [
          {
            orderId: order._id,
            lineNo: existingCount + 1,
            roundNumber: oldItem.roundNumber ?? 1,
            productId: pricedItem.input.productId,
            productSizeId: pricedItem.input.productSizeId,
            productName: pricedItem.snapshot.product.name,
            typeName: pricedItem.snapshot.type.name,
            sizeName: pricedItem.snapshot.size.name,
            unitSellingPrice: toDecimal128(pricedItem.unitSellingPrice),
            addonNames: pricedItem.snapshot.addons.map((addon) => addon.name),
            recipeSnapshot: pricedItem.snapshot.recipe.map((ingredient) => ({
              materialId: ingredient.materialId,
              quantitySmall: toDecimal128(ingredient.quantitySmall),
              materialName: ingredient.materialName,
              unitName: ingredient.unitName
            })),
            quantity: pricedItem.input.quantity,
            lineSubtotal: toDecimal128(pricedItem.lineSubtotal),
            actualInventoryCost: toDecimal128(ZERO),
            actualProfit: toDecimal128(ZERO),
            notes: pricedItem.input.notes,
            status: 'PREPARING'
          }
        ],
        { session: tx.session }
      );

      const allocated = await allocate(
        requirements,
        {
          type: 'ORDER_ITEM',
          id: String(newItem._id),
          orderItemId: newItem._id,
          occurredOn: order.businessDate,
          reason: 'حجز خامات الصنف البديل'
        },
        { ...context, ...tx }
      );

      const itemCost = allocated.allocations.reduce(
        (sum, entry) => add(sum, entry.inventoryValue),
        ZERO
      );
      newItem.allocationIds = allocated.allocations.map((entry) => entry._id);
      newItem.actualInventoryCost = toDecimal128(itemCost);
      newItem.actualProfit = toDecimal128(subtract(newItem.lineSubtotal, itemCost));
      await newItem.save({ session: tx.session });
      await itemEvent(models, order, newItem, 'PREPARING', 'ITEM_SWAPPED_IN', context, tx);

      // Step 4: Refresh order financial totals
      const refreshed = await refreshTotals(models, order, context, tx);

      return {
        order,
        oldItem,
        newItem,
        warnings: allocated.warnings ?? [],
        totals: {
          subtotal: toApiString(order.subtotal),
          total: toApiString(order.total),
          balanceDue: toApiString(order.balanceDue)
        },
        progress: refreshed.progress
      };
    },
    context,
    context.transactionOptions
  );
}

export async function cancelWholeOrder(orderId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      const order = await models.Order.findOne({
        _id: orderId,
        version: input.expectedVersion
      }).session(tx.session);
      if (!order || !['CONFIRMED', 'PREPARING', 'READY'].includes(order.status))
        throw new ApiError({
          code: 'ORDER_CANCEL_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير متاح للإلغاء أو تغير'
        });
      // Whole-order cancellation is forbidden once any item is ready.
      const readyItem = await models.OrderItem.findOne({ orderId, status: 'READY' }).session(
        tx.session
      );
      if (readyItem)
        throw new ApiError({
          code: 'ORDER_HAS_READY_ITEMS',
          status: 409,
          messageAr: 'لا يمكن إلغاء الطلب — يوجد أصناف جاهزة'
        });
      const items = await models.OrderItem.find({
        orderId,
        status: { $in: ['PREPARING', 'READY'] }
      }).session(tx.session);
      const restore = context.inventoryPort?.restore ?? restoreAllocations;
      let restoredCount = 0;
      for (const item of items) {
        const restored = await restore(item.allocationIds ?? [], input.reason, {
          ...context,
          ...tx
        });
        restoredCount += restored.filter((entry) => !entry.alreadyRestored).length;
        await itemEvent(models, order, item, 'CANCELLED', 'ORDER_CANCELLED', context, tx);
        item.cancellationReason = input.reason;
        await item.save({ session: tx.session });
      }
      const originalTotal = toApiString(order.total ?? ZERO);
      await refreshTotals(models, order, context, tx);
      const refundCase = await refundOverpaymentIfNeeded(order, input.reason, context, tx);
      order.cancellationReason = input.reason;
      await statusEvent(models, order, 'CANCELLED', 'ORDER_CANCELLED', context, tx);
      const closeAssignments = context.orderCasesDeliveryPort?.closeForCancelledOrder;
      if (closeAssignments) await closeAssignments(order._id, input.reason, { ...context, ...tx });
      const revertCustomer = context.customersPort?.revertOrderMetrics;
      if (revertCustomer && order.customerId) {
        await revertCustomer(order.customerId, originalTotal, { ...context, ...tx });
      }
      return {
        order,
        restoredAllocations: restoredCount,
        refundCase
      };
    },
    context,
    context.transactionOptions
  );
}

export async function markOrderItemReady(itemId, input = {}, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      // PRP-D19: Atomic direct findOneAndUpdate to eliminate lock windows and write conflicts
      const itemFilter = {
        _id: itemId,
        status: 'PREPARING'
      };
      if (input.expectedItemVersion !== undefined) {
        itemFilter.version = input.expectedItemVersion;
      }

      const now = context.now ?? new Date();
      let item;
      if (typeof models.OrderItem.findOneAndUpdate === 'function') {
        item = await models.OrderItem.findOneAndUpdate(
          itemFilter,
          { $set: { status: 'READY', preparedAt: now } },
          { new: true, session: tx.session }
        );
        if (item && !item.preparedAt) {
          item.preparedAt = now;
        }
      } else {
        item = await models.OrderItem.findOne(itemFilter).session(tx.session);
        if (item) {
          item.status = 'READY';
          item.preparedAt = now;
          if (typeof item.save === 'function') await item.save({ session: tx.session });
        }
      }

      if (!item)
        throw new ApiError({
          code: 'ORDER_ITEM_READY_CONFLICT',
          status: 409,
          messageAr: 'الصنف غير متاح للتحضير أو تغير'
        });

      // PRP-D04: Decouple item-level OCC from whole-order OCC to allow concurrent item prep
      const orderFilter = { _id: item.orderId };
      if (input.expectedOrderVersion !== undefined) {
        orderFilter.version = input.expectedOrderVersion;
      }
      const order = await models.Order.findOne(orderFilter).session(tx.session);
      if (!order || !['CONFIRMED', 'PREPARING', 'READY'].includes(order.status))
        throw new ApiError({
          code: 'ORDER_READY_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير متاح للتحضير أو تغير'
        });

      // PRP-F16: Track prep duration SLA
      if (order.createdAt) {
        item.prepDurationSeconds = Math.max(0, Math.floor((now.getTime() - new Date(order.createdAt).getTime()) / 1000));
      }

      await itemEvent(models, order, item, 'READY', 'ITEM_READY', context, tx);
      const items = await models.OrderItem.find({ orderId: order._id }).session(tx.session);
      const progress = progressOf(items);

      if (progress.total > 0 && progress.ready === progress.total) {
        order.preparedAt = now;
        if (order.createdAt) {
          order.prepDurationSeconds = Math.max(0, Math.floor((now.getTime() - new Date(order.createdAt).getTime()) / 1000));
        }
        await statusEvent(models, order, 'READY', 'ALL_ITEMS_READY', context, tx);
      } else {
        order.eventSequence = (order.eventSequence || 0) + 1;
        if (typeof models.Order.updateOne === 'function') {
          await models.Order.updateOne(
            { _id: order._id },
            { $inc: { eventSequence: 1 } },
            { session: tx.session }
          );
        } else if (typeof order.save === 'function') {
          await order.save({ session: tx.session });
        }
        await record(
          'order.updated',
          order._id,
          {
            orderId: String(order._id),
            orderNumber: order.orderNumber,
            toStatus: order.status,
            sequence: order.eventSequence
          },
          { ...context, ...tx }
        );
      }
      return {
        item,
        order: {
          id: String(order._id),
          status: order.status,
          progress,
          eventSequence: order.eventSequence
        }
      };
    },
    context,
    context.transactionOptions
  );
}

export async function markWholeOrderReady(orderId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      const order = await models.Order.findOne({
        _id: orderId,
        version: input.expectedVersion
      }).session(tx.session);
      if (!order || !['CONFIRMED', 'PREPARING', 'READY'].includes(order.status))
        throw new ApiError({
          code: 'ORDER_READY_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير متاح للتحضير أو تغير'
        });
      const pending = await models.OrderItem.find({
        orderId: order._id,
        status: 'PREPARING'
      }).session(tx.session);
      if (!pending.length)
        throw new ApiError({
          code: 'ORDER_ALREADY_READY',
          status: 409,
          messageAr: 'الطلب جاهز بالفعل'
        });
      // PRP-D05: Single Mutation Flush - bulk update items and events to avoid N*save() lock contention
      const now = context.now ?? new Date();
      const prepDuration = order.createdAt
        ? Math.max(0, Math.floor((now.getTime() - new Date(order.createdAt).getTime()) / 1000))
        : 0;

      if (typeof models.OrderItem.updateMany === 'function') {
        await models.OrderItem.updateMany(
          { orderId: order._id, status: 'PREPARING' },
          { $set: { status: 'READY', preparedAt: now, prepDurationSeconds: prepDuration } },
          { session: tx.session }
        );
      } else {
        for (const item of pending) {
          item.status = 'READY';
          item.preparedAt = now;
          item.prepDurationSeconds = prepDuration;
          if (typeof item.save === 'function') await item.save({ session: tx.session });
        }
      }

      const itemEvents = pending.map((item) => {
        order.eventSequence = (order.eventSequence || 0) + 1;
        item.status = 'READY';
        item.preparedAt = now;
        item.prepDurationSeconds = prepDuration;
        return {
          orderId: order._id,
          orderItemId: item._id,
          fromStatus: 'PREPARING',
          toStatus: 'READY',
          reasonCode: 'ITEM_READY',
          actorType: context.actorType,
          actorId: context.actorId,
          sequence: order.eventSequence,
          requestId: context.requestId
        };
      });

      if (typeof models.OrderItemStatusEvent?.insertMany === 'function') {
        await models.OrderItemStatusEvent.insertMany(itemEvents, { session: tx.session });
      } else if (typeof models.OrderItemStatusEvent?.create === 'function') {
        await models.OrderItemStatusEvent.create(itemEvents, { session: tx.session });
      }

      const items = await models.OrderItem.find({ orderId: order._id }).session(tx.session);
      const progress = progressOf(items);
      if (progress.total > 0 && progress.ready === progress.total) {
        order.preparedAt = now;
        if (order.createdAt) {
          order.prepDurationSeconds = prepDuration;
        }
        await statusEvent(models, order, 'READY', 'ALL_ITEMS_READY', context, tx);
      } else {
        order.eventSequence = (order.eventSequence || 0) + 1;
        if (typeof models.Order.updateOne === 'function') {
          await models.Order.updateOne(
            { _id: order._id },
            { $inc: { eventSequence: 1 } },
            { session: tx.session }
          );
        } else if (typeof order.save === 'function') {
          await order.save({ session: tx.session });
        }
        await record(
          'order.updated',
          order._id,
          {
            orderId: String(order._id),
            orderNumber: order.orderNumber,
            toStatus: order.status,
            sequence: order.eventSequence
          },
          { ...context, ...tx }
        );
      }
      return {
        order: {
          id: String(order._id),
          status: order.status,
          progress,
          eventSequence: order.eventSequence,
          preparedAt: order.preparedAt,
          prepDurationSeconds: order.prepDurationSeconds
        },
        readyCount: pending.length
      };
    },
    context,
    context.transactionOptions
  );
}

/**
 * PRP-F04 & PRP-D15: Revert ready order item back to preparing (Item Undo)
 */
export async function revertOrderItemToPreparing(itemId, input = {}, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      let item = null;
      if (typeof models.OrderItem.findOneAndUpdate === 'function') {
        item = await models.OrderItem.findOneAndUpdate(
          { _id: itemId, status: 'READY' },
          { $set: { status: 'PREPARING', preparedAt: null, prepDurationSeconds: null } },
          { new: true, session: tx.session }
        );
      } else {
        item = await models.OrderItem.findOne({ _id: itemId, status: 'READY' }).session(tx.session);
        if (item) {
          item.status = 'PREPARING';
          item.preparedAt = null;
          item.prepDurationSeconds = null;
          if (typeof item.save === 'function') await item.save({ session: tx.session });
        }
      }

      if (!item) {
        throw new ApiError({
          code: 'ORDER_ITEM_REVERT_CONFLICT',
          status: 409,
          messageAr: 'الصنف ليس في حالة جاهز أو تم تعديله'
        });
      }

      const order = await models.Order.findOne({ _id: item.orderId }).session(tx.session);
      if (!order || !['CONFIRMED', 'PREPARING', 'READY'].includes(order.status)) {
        throw new ApiError({
          code: 'ORDER_REVERT_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير متاح للإرجاع'
        });
      }

      await itemEvent(models, order, item, 'PREPARING', 'ITEM_REVERTED', context, tx);

      // If the whole order was READY, revert whole order status back to PREPARING
      if (order.status === 'READY') {
        order.preparedAt = null;
        order.prepDurationSeconds = null;
        await statusEvent(models, order, 'PREPARING', 'ITEM_REVERTED_TO_PREP', context, tx);
      } else {
        order.eventSequence = (order.eventSequence || 0) + 1;
        if (typeof models.Order.updateOne === 'function') {
          await models.Order.updateOne(
            { _id: order._id },
            { $inc: { eventSequence: 1 } },
            { session: tx.session }
          );
        } else if (typeof order.save === 'function') {
          await order.save({ session: tx.session });
        }
        await record(
          'order.updated',
          order._id,
          {
            orderId: String(order._id),
            orderNumber: order.orderNumber,
            toStatus: order.status,
            sequence: order.eventSequence
          },
          { ...context, ...tx }
        );
      }

      await record(
        'order.item_reverted',
        order._id,
        {
          aggregateType: 'OrderItem',
          orderId: String(order._id),
          itemId: String(item._id),
          sequence: order.eventSequence
        },
        { ...context, ...tx }
      );

      const items = await models.OrderItem.find({ orderId: order._id }).session(tx.session);
      const progress = progressOf(items);

      return {
        item,
        order: {
          id: String(order._id),
          status: order.status,
          progress,
          eventSequence: order.eventSequence
        }
      };
    },
    context,
    context.transactionOptions
  );
}

/**
 * PRP-F08 & PRP-D15: Revert whole completed order back to preparing queue (Order Undo)
 */
export async function revertWholeOrderToPreparing(orderId, input = {}, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      const orderFilter = { _id: orderId };
      if (input.expectedVersion !== undefined) {
        orderFilter.version = input.expectedVersion;
      }
      const order = await models.Order.findOne(orderFilter).session(tx.session);
      if (!order || !['READY', 'PREPARING'].includes(order.status)) {
        throw new ApiError({
          code: 'ORDER_REVERT_CONFLICT',
          status: 409,
          messageAr: 'الطلب ليس في حالة جاهز للإرجاع أو تم إكماله/إلغاؤه'
        });
      }

      // Revert all READY items back to PREPARING
      let revertedCount = 0;
      if (typeof models.OrderItem.updateMany === 'function') {
        const updateRes = await models.OrderItem.updateMany(
          { orderId: order._id, status: 'READY' },
          { $set: { status: 'PREPARING', preparedAt: null, prepDurationSeconds: null } },
          { session: tx.session }
        );
        revertedCount = updateRes?.modifiedCount ?? 0;
      } else {
        const readyItems = await models.OrderItem.find({ orderId: order._id, status: 'READY' }).session(tx.session);
        for (const item of readyItems) {
          item.status = 'PREPARING';
          item.preparedAt = null;
          item.prepDurationSeconds = null;
          if (typeof item.save === 'function') await item.save({ session: tx.session });
          revertedCount++;
        }
      }

      order.preparedAt = null;
      order.prepDurationSeconds = null;
      await statusEvent(models, order, 'PREPARING', 'WHOLE_ORDER_REVERTED', context, tx);

      await record(
        'order.reverted_to_preparing',
        order._id,
        {
          orderId: String(order._id),
          orderNumber: order.orderNumber,
          toStatus: 'PREPARING',
          revertedCount,
          sequence: order.eventSequence
        },
        { ...context, ...tx }
      );

      const items = await models.OrderItem.find({ orderId: order._id }).session(tx.session);
      const progress = progressOf(items);

      return {
        order: {
          id: String(order._id),
          status: order.status,
          progress,
          eventSequence: order.eventSequence
        },
        revertedCount
      };
    },
    context,
    context.transactionOptions
  );
}
export async function completeTakeawayOrder(orderId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      const order = await models.Order.findOne({
        _id: orderId,
        version: input.expectedVersion,
        fulfillmentType: 'TAKEAWAY',
        status: 'READY'
      }).session(tx.session);
      if (!order)
        throw new ApiError({
          code: 'ORDER_COMPLETE_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير جاهز للإتمام أو تغير'
        });
      let payment = null,
        drawerTransaction = null;
      if (compare(toApiString(order.balanceDue), ZERO) > 0) {
        if (!input.payment)
          throw new ApiError({
            code: 'ORDER_PAYMENT_REQUIRED',
            status: 409,
            messageAr: 'يوجد مبلغ متبق على الطلب'
          });
        const method = input.payment.method ?? 'CASH';
        const collect =
          method === 'CARD'
            ? (context.paymentsPort?.collectCard ?? collectCard)
            : (context.paymentsPort?.collect ?? collectCash);
        const collected = await collect(
          orderId,
          {
            method,
            collectionMode: 'DIRECT',
            amount: toApiString(order.balanceDue),
            expectedOrderVersion: order.version
          },
          { ...context, ...tx }
        );
        payment = collected.payment;
        drawerTransaction = collected.drawerTransaction;
      }
      const live = await models.Order.findById(orderId).session(tx.session);
      await refreshTotals(models, live, context, tx);
      await statusEvent(models, live, 'COMPLETED', 'TAKEAWAY_COMPLETED', context, tx);
      const finalize = context.invoicesPort?.finalize ?? finalizeInvoice;
      const { invoice } = await finalize(orderId, { ...context, ...tx });
      const recordCompletion = context.customersPort?.recordCompletion;
      if (recordCompletion && live.customerId)
        await recordCompletion(live.customerId, { ...context, ...tx });
      return { order: live, payment, drawerTransaction, invoice };
    },
    context,
    context.transactionOptions
  );
}

export async function completeTableOrder(orderId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      const order = await models.Order.findOne({
        _id: orderId,
        version: input.expectedVersion,
        fulfillmentType: 'DINE_IN',
        status: 'READY'
      }).session(tx.session);
      if (!order)
        throw new ApiError({
          code: 'ORDER_COMPLETE_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير جاهز للإتمام أو تغير'
        });
      if (!context.tablesPort?.closeSession)
        throw new ApiError({
          code: 'TABLE_PORT_UNAVAILABLE',
          status: 503,
          messageAr: 'خدمة الطاولات غير متاحة'
        });
      return context.tablesPort.closeSession(orderId, input, { ...context, ...tx });
    },
    context,
    context.transactionOptions
  );
}

export async function completeOrderForSession(orderId, context = {}) {
  const models = context.orderModels ?? defaults;
  const session = context.session ?? context.tx?.session;
  const query = models.Order.findById(orderId);
  const order = session && typeof query?.session === 'function' ? await query.session(session) : await query;
  if (!order) return null;
  const tx = session ? { session } : {};
  await statusEvent(models, order, 'COMPLETED', 'TABLE_SESSION_CLOSED', context, tx);
  const recordCompletion = context.customersPort?.recordCompletion;
  if (recordCompletion && order.customerId) {
    await recordCompletion(order.customerId, { ...context, ...tx });
  }
  return order;
}

export async function completeDeliveredOrder(orderId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      const order = await models.Order.findOne({
        _id: orderId,
        version: input.expectedVersion,
        fulfillmentType: 'DELIVERY',
        status: { $in: ['READY', 'OUT_FOR_DELIVERY'] }
      }).session(tx.session);
      if (!order)
        throw new ApiError({
          code: 'ORDER_COMPLETE_CONFLICT',
          status: 409,
          messageAr: 'الطلب غير جاهز للإتمام أو تغير'
        });
      if (!context.deliveryPort?.confirmReceipt)
        throw new ApiError({
          code: 'DELIVERY_PORT_UNAVAILABLE',
          status: 503,
          messageAr: 'خدمة التوصيل غير متاحة'
        });
      return context.deliveryPort.confirmReceipt(orderId, input, { ...context, ...tx });
    },
    context,
    context.transactionOptions
  );
}

export async function getOrderForPayment(orderId, expectedVersion, context = {}) {
  const models = context.orderModels ?? defaults;
  const q = models.Order.findById(orderId).lean();
  const order = context.session && typeof q?.session === 'function' ? await q.session(context.session) : await q;
  if (!order)
    throw new ApiError({ code: 'ORDER_NOT_FOUND', status: 404, messageAr: 'الطلب غير موجود' });
  if (
    expectedVersion !== undefined &&
    expectedVersion !== null &&
    order.version !== expectedVersion
  )
    throw new ApiError({
      code: 'ORDER_VERSION_CONFLICT',
      status: 409,
      messageAr: 'الطلب تغير، أعد تحميل الصفحة'
    });
  return {
    orderNumber: order.orderNumber,
    status: order.status,
    balanceDue: toApiString(order.balanceDue),
    deliveryAssignmentId: order.currentDeliveryAssignmentId
      ? String(order.currentDeliveryAssignmentId)
      : null,
    assignedDelegateId: order.assignedDelegateId ? String(order.assignedDelegateId) : null
  };
}

export async function applyOrderPaymentSummary(orderId, deltas, context = {}) {
  // Defense in depth: deltas arrive from validated payment flows, but a
  // negative delta would silently corrupt paid/refunded totals, so reject it
  // here. Zero is a harmless no-op and stays allowed.
  for (const key of ['paidDelta', 'refundedDelta']) {
    const delta = deltas[key];
    if (delta !== undefined && delta !== null && compare(delta, '0') < 0)
      throw new ApiError({
        code: 'ORDER_INVALID_DELTA',
        status: 422,
        messageAr: 'قيمة الدفعة غير صالحة'
      });
  }
  return runInTransaction(
    async (tx) => {
      const models = context.orderModels ?? defaults;
      const query = { _id: orderId };
      if (deltas.expectedVersion !== undefined && deltas.expectedVersion !== null)
        query.version = deltas.expectedVersion;
      const order = await models.Order.findOne(query).session(tx.session);
      if (!order)
        throw new ApiError({
          code: 'ORDER_VERSION_CONFLICT',
          status: 409,
          messageAr: 'الطلب تغير، أعد تحميل الصفحة'
        });
      if (deltas.paidDelta)
        order.paidAmount = toDecimal128(
          add(toApiString(order.paidAmount ?? ZERO), deltas.paidDelta)
        );
      if (deltas.refundedDelta)
        order.refundedAmount = toDecimal128(
          add(toApiString(order.refundedAmount ?? ZERO), deltas.refundedDelta)
        );
      const projection = paymentProjection(order);
      order.balanceDue = toDecimal128(projection.due);
      order.paymentStatus = projection.paymentStatus;
      await order.save({ session: tx.session });
      return {
        id: String(order._id),
        orderNumber: order.orderNumber,
        balanceDue: projection.due,
        total: toApiString(order.total),
        paymentStatus: projection.paymentStatus,
        version: order.version
      };
    },
    context,
    context.transactionOptions
  );
}

export async function getOrderPaymentSummary(orderId, context = {}) {
  const models = context.orderModels ?? defaults;
  const q = models.Order.findById(orderId).lean();
  const order = context.session && typeof q?.session === 'function' ? await q.session(context.session) : await q;
  if (!order)
    throw new ApiError({ code: 'ORDER_NOT_FOUND', status: 404, messageAr: 'الطلب غير موجود' });
  return { total: toApiString(order.total) };
}

export async function getOrderInvoicePayload(orderId, context = {}) {
  const models = context.orderModels ?? defaults;
  const orderQ = models.Order.findById(orderId).lean();
  const order =
    context.session && typeof orderQ?.session === 'function'
      ? await orderQ.session(context.session)
      : await orderQ;
  if (!order)
    throw new ApiError({ code: 'ORDER_NOT_FOUND', status: 404, messageAr: 'الطلب غير موجود' });
  const itemsQ = models.OrderItem.find({ orderId, status: { $ne: 'CANCELLED' } }).lean();
  const items =
    context.session && typeof itemsQ?.session === 'function'
      ? await itemsQ.session(context.session)
      : await itemsQ;
  return {
    order: {
      id: String(order._id),
      orderNumber: order.orderNumber,
      status: order.status,
      channel: order.channel,
      fulfillmentType: order.fulfillmentType,
      tableSessionId: order.tableSessionId ? String(order.tableSessionId) : null,
      invoiceRevision: order.invoiceRevision
    },
    items: items.map((item) => ({
      productName: item.productName,
      typeName: item.typeName ?? null,
      sizeName: item.sizeName,
      addonNames: item.addonNames ?? [],
      addons: (item.addonNames ?? []).map((name) => ({ name })),
      notes: item.notes ?? null,
      quantity: item.quantity,
      unitSellingPrice: toApiString(item.unitSellingPrice),
      lineSubtotal: toApiString(item.lineSubtotal)
    })),
    totals: {
      subtotal: toApiString(order.subtotal),
      discount: toApiString(order.discount),
      tax: toApiString(order.tax),
      deliveryFee: toApiString(order.deliveryFee),
      total: toApiString(order.total)
    },
    customer: { name: order.customerName, phone: order.customerPhone },
    balanceDue: calculateBalanceDue(toApiString(order.total), {
      netPaid: subtract(
        toApiString(order.paidAmount ?? ZERO),
        toApiString(order.refundedAmount ?? ZERO)
      )
    })
  };
}

export async function bindGuestSessionToOrder(orderId, guestSessionId, context = {}) {
  const models = context.orderModels ?? defaults;
  const session = context.session ?? context.tx?.session;
  const options = session ? { session } : {};
  const setFields = { tableGuestSessionId: guestSessionId };
  if (context.tableNumber) setFields.tableNumber = String(context.tableNumber);
  return models.Order.updateOne(
    { _id: orderId },
    { $set: setFields },
    options
  );
}

// DRW-13 / DRW-C13: Pre-Close guard query for unsettled shift orders
export async function hasUnsettledShiftOrders(shiftId, context = {}) {
  const models = context.orderModels ?? defaults;
  if (!models?.Order?.exists) return false;
  const session = context.session ?? context.tx?.session;
  const query = {
    paymentStatus: { $in: ['PENDING', 'COLLECTED'] },
    status: { $nin: ['COMPLETED', 'CANCELLED'] }
  };
  const q = models.Order.exists(query);
  return Boolean(session && typeof q?.session === 'function' ? await q.session(session) : await q);
}

