import { add, compare, roundMoney, subtract, toApiString } from '../../platform/database/decimal.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { ApiError } from '../../platform/http/api-error.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { RawMaterial } from '../inventory/inventory.models.js';
import { createBatchFromPurchase } from '../inventory/inventory.service.js';
import { MAX_PRICE_CONTAGION_RATIO } from './purchase.constants.js';
import { PurchaseGroup, PurchaseItem, SupplierPurchaseInvoice } from './purchase.models.js';
import { settleRegisteredPurchaseInvoice } from './purchase-settlement.port.js';
const defaults = { PurchaseGroup, PurchaseItem, SupplierPurchaseInvoice };

async function recompute(groupId, models, context) {
  const items = await models.PurchaseItem.find({ groupId }).session(context.session);
  const registeredCount = items.filter((item) => item.status === 'REGISTERED').length;
  const group = await models.PurchaseGroup.findById(groupId).session(context.session);
  if (!group) return { group: null, invoices: [] };

  // PUR-C20: Guard against recompute collision & ensure OCC consistency
  group.registeredCount = registeredCount;
  group.status =
    registeredCount === items.length
      ? 'REGISTERED'
      : registeredCount
        ? 'PARTIALLY_REGISTERED'
        : 'SPLIT';
  if (group.status === 'REGISTERED') {
    group.registeredAt = new Date();
    group.registeredBy = context.actorId;
  }
  await group.save({ session: context.session });
  const invoices = await models.SupplierPurchaseInvoice.find({ groupId }).session(context.session);
  for (const invoice of invoices) {
    const owned = items.filter((item) => String(item.supplierInvoiceId) === String(invoice._id));
    invoice.registeredCount = owned.filter((item) => item.status === 'REGISTERED').length;
    invoice.status =
      invoice.registeredCount === invoice.itemCount
        ? 'REGISTERED'
        : invoice.registeredCount
          ? 'PARTIALLY_REGISTERED'
          : 'UNREGISTERED';
    await invoice.save({ session: context.session });
  }
  return { group, invoices };
}

async function registerOne(itemId, input, models, context) {
  const item = await models.PurchaseItem.findOne({
    _id: itemId,
    version: input.expectedVersion,
    status: 'PENDING'
  }).session(context.session);
  if (!item)
    throw new ApiError({
      code: 'PURCHASE_ITEM_ALREADY_REGISTERED_OR_STALE',
      status: 409,
      messageAr: 'العنصر مسجل بالفعل أو تم تعديله'
    });
  const group = await models.PurchaseGroup.findOne({
    _id: item.groupId,
    status: { $in: ['SPLIT', 'PARTIALLY_REGISTERED'] },
    splitOutdated: false,
    deletedAt: null
  }).session(context.session);
  if (!group || !item.supplierInvoiceId)
    throw new ApiError({
      code: 'PURCHASE_SPLIT_REQUIRED',
      status: 409,
      messageAr: 'يجب تقسيم الفاتورة حسب المورد أولًا'
    });
  const batchSeq = await nextSequence('raw-material-batch', context);
  const registerBatch = context.inventoryPort?.createBatch ?? createBatchFromPurchase;
  const inventory = await registerBatch(
    {
      materialId: item.materialId,
      supplierId: item.supplierId,
      supplierSnapshot: item.supplierSnapshot,
      purchaseReceiptItemId: item._id,
      batchNumber: `BAT-${String(batchSeq).padStart(7, '0')}`,
      quantityLarge: item.quantityLarge.toString(),
      largeUnitPrice: item.largeUnitPrice.toString(),
      receivedOn: input.receivedOn,
      expiryOn: input.expiryOn ?? null
    },
    { ...context, models: context.inventoryModels }
  );
  item.status = 'REGISTERED';
  item.batchId = inventory.batch._id;
  item.movementId = inventory.movement._id;
  item.receivedOn = input.receivedOn;
  item.expiryOn = input.expiryOn ?? null;
  item.registeredAt = new Date();
  item.registeredBy = context.actorId;
  await item.save({ session: context.session });

  // PUR-S18: Recipe Cost Contagion Guard - detect price spikes vs reference price
  const currentPrice = Number(item.largeUnitPrice?.toString?.() || item.largeUnitPrice) || 0;
  const refPrice = Number(item.lastBatchPriceSnapshot?.toString?.() || item.lastBatchPriceSnapshot) || 0;
  const priceContagionWarning =
    refPrice > 0 && currentPrice > refPrice * MAX_PRICE_CONTAGION_RATIO
      ? {
          materialId: String(item.materialId),
          referencePrice: refPrice,
          newPrice: currentPrice,
          ratio: Number((currentPrice / refPrice).toFixed(2))
        }
      : null;

  // PUR-F01: Automatically register supplier to material's suppliers list if not already registered
  const rawMaterialModel =
    context.models?.RawMaterial ??
    context.inventoryModels?.RawMaterial ??
    (!context.purchaseModels ? RawMaterial : null);
  if (rawMaterialModel?.updateOne) {
    await rawMaterialModel
      .updateOne({ _id: item.materialId }, { $addToSet: { suppliers: item.supplierId } })
      .session(context.session);
  }

  return { item, batch: inventory.batch, movement: inventory.movement, priceContagionWarning };
}

export async function registerPurchaseItem(itemId, input, context = {}) {
  const result = await runInTransaction(
    async (tx) => {
      const models = context.purchaseModels ?? defaults;
      const preItem =
        typeof models.PurchaseItem.findById === 'function'
          ? await models.PurchaseItem.findById(itemId).select({ supplierInvoiceId: 1 }).session(tx.session)
          : null;
      const preInvoice =
        preItem?.supplierInvoiceId && typeof models.SupplierPurchaseInvoice.findById === 'function'
          ? await models.SupplierPurchaseInvoice.findById(preItem.supplierInvoiceId)
              .select({ status: 1 })
              .session(tx.session)
          : null;
      const wasAlreadyRegistered = preInvoice?.status === 'REGISTERED';

      const registered = await registerOne(itemId, input, models, { ...context, ...tx });
      const statuses = await recompute(registered.item.groupId, models, { ...context, ...tx });
      const invoice = statuses.invoices.find(
        (i) => String(i._id) === String(registered.item.supplierInvoiceId)
      );

      // PUR-F20 & PUR-S08: Settle newly registered invoice (Credit, Partial/Deposit, or Full Cash/Bank/Wallet)
      let settlement = null;
      if (
        !wasAlreadyRegistered &&
        (input.postAsDebt || compare(String(input.paidAmount || '0'), '0') > 0) &&
        invoice &&
        invoice.status === 'REGISTERED'
      ) {
        settlement = await settleRegisteredPurchaseInvoice(
          invoice,
          {
            postAsDebt: Boolean(input.postAsDebt),
            paidAmount: input.paidAmount ?? '0',
            paymentMethod: input.paymentMethod ?? 'CREDIT',
            occurredOn: input.receivedOn
          },
          { ...context, ...tx }
        );
      }

      // PUR-F15: Outbox event & audit emission on purchase registration
      if (!context.purchaseModels || context.outboxModel || typeof context.enqueueDomainEvent === 'function') {
        const emitEvent = context.enqueueDomainEvent ?? enqueueDomainEvent;
        const outboxSeq = await nextSequence(`outbox:PurchaseGroup:${registered.item.groupId}`, { ...context, ...tx });
        await emitEvent(
          {
            aggregateType: 'SupplierPurchaseInvoice',
            aggregateId: String(registered.item.groupId),
            eventType: 'purchase.item_registered',
            payload: {
              groupId: String(registered.item.groupId),
              itemId: String(registered.item._id),
              materialId: String(registered.item.materialId),
              supplierId: String(registered.item.supplierId),
              batchId: String(registered.batch?._id)
            },
            sequence: outboxSeq
          },
          { ...context, ...tx }
        );
      }
      if (!context.purchaseModels || context.auditModel) {
        await writeAudit(
          {
            eventType: 'PURCHASE_ITEM_REGISTERED',
            category: 'FINANCIAL',
            module: 'purchases',
            action: 'REGISTERED',
            actor: { type: context.actorType ?? 'EMPLOYEE', id: context.actorId },
            entity: { type: 'PurchaseItem', id: registered.item._id },
            result: 'SUCCESS',
            severity: 'INFO',
            metadataSafe: {
              groupId: String(registered.item.groupId),
              batchId: registered.batch?._id ? String(registered.batch._id) : null,
              lineTotal: toApiString(registered.item.lineTotal),
              settled: Boolean(settlement)
            },
            requestId: context.requestId
          },
          { ...context, ...tx }
        );
      }

      return {
        ...registered,
        group: statuses.group,
        supplierInvoice: invoice,
        settlement
      };
    },
    context,
    context.transactionOptions
  );
  const warningsSummary = context.warningsPort?.getSummary
    ? await context.warningsPort.getSummary(context)
    : null;
  return { ...result, warningsSummary };
}
export async function registerPurchaseItems(groupId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.purchaseModels ?? defaults;
      const group = await models.PurchaseGroup.findOne({
        _id: groupId,
        version: input.expectedVersion,
        status: { $in: ['SPLIT', 'PARTIALLY_REGISTERED'] },
        splitOutdated: false,
        deletedAt: null
      }).session(tx.session);
      if (!group)
        throw new ApiError({
          code: 'PURCHASE_GROUP_REGISTRATION_CONFLICT',
          status: 409,
          messageAr: 'الفاتورة تغيرت أو غير جاهزة للتسجيل'
        });
      const owned = await models.PurchaseItem.countDocuments({
        _id: { $in: input.items.map((i) => i.purchaseItemId) },
        groupId
      }).session(tx.session);
      if (owned !== input.items.length)
        throw new ApiError({
          code: 'PURCHASE_ITEMS_GROUP_MISMATCH',
          status: 422,
          messageAr: 'أحد العناصر لا يتبع الفاتورة'
        });

      // Snapshot invoice statuses BEFORE registration so we NEVER double-settle previously registered invoices
      const existingInvoices =
        typeof models.SupplierPurchaseInvoice.find === 'function'
          ? await models.SupplierPurchaseInvoice.find({ groupId }).session(tx.session)
          : [];
      const previouslyRegisteredInvoiceIds = new Set(
        existingInvoices
          .filter((inv) => inv.status === 'REGISTERED')
          .map((inv) => String(inv._id))
      );

      const registered = [];
      for (const item of input.items)
        registered.push(
          await registerOne(
            item.purchaseItemId,
            {
              receivedOn: item.receivedOn,
              expiryOn: item.expiryOn,
              expectedVersion: item.expectedItemVersion
            },
            models,
            { ...context, ...tx }
          )
        );
      const statuses = await recompute(groupId, models, { ...context, ...tx });

      // PUR-F20 & PUR-S08: Settle ONLY newly registered invoices using exact Decimal arithmetic
      const settlements = [];
      const totalPaidInput = String(input.paidAmount || '0').trim() || '0';
      const hasPaidInput = compare(totalPaidInput, '0') > 0;
      if (input.postAsDebt || hasPaidInput) {
        const newlyRegisteredInvoices = statuses.invoices.filter(
          (inv) =>
            inv.status === 'REGISTERED' && !previouslyRegisteredInvoiceIds.has(String(inv._id))
        );
        const totalNewSubtotal = newlyRegisteredInvoices.reduce(
          (sum, inv) => add(sum, toApiString(inv.subtotal)),
          '0'
        );
        if (hasPaidInput && newlyRegisteredInvoices.length > 0 && compare(totalPaidInput, totalNewSubtotal) > 0) {
          throw new ApiError({
            code: 'PAYMENT_EXCEEDS_INVOICE_TOTAL',
            status: 422,
            messageAr: 'المبلغ المدفوع يتجاوز إجمالي فواتير الموردين المسجلة في هذه العملية'
          });
        }

        let remainingPaid = totalPaidInput;
        for (const invoice of newlyRegisteredInvoices) {
          const invSubtotal = toApiString(invoice.subtotal);
          let allocatedPaid = '0';
          if (compare(remainingPaid, '0') > 0) {
            allocatedPaid =
              compare(remainingPaid, invSubtotal) >= 0 ? invSubtotal : roundMoney(remainingPaid);
            remainingPaid = subtract(remainingPaid, allocatedPaid);
          }
          const s = await settleRegisteredPurchaseInvoice(
            invoice,
            {
              postAsDebt: Boolean(input.postAsDebt),
              paidAmount: allocatedPaid,
              paymentMethod: input.paymentMethod ?? 'CREDIT',
              occurredOn: input.items[0]?.receivedOn
            },
            { ...context, ...tx }
          );
          if (s) settlements.push(s);
        }
      }

      // PUR-F15: Outbox event & audit emission on bulk purchase registration
      if (!context.purchaseModels || context.outboxModel || typeof context.enqueueDomainEvent === 'function') {
        const emitEvent = context.enqueueDomainEvent ?? enqueueDomainEvent;
        const outboxSeq = await nextSequence(`outbox:PurchaseGroup:${groupId}`, { ...context, ...tx });
        await emitEvent(
          {
            aggregateType: 'PurchaseGroup',
            aggregateId: String(groupId),
            eventType: 'purchase.items_registered',
            payload: {
              groupId: String(groupId),
              registeredCount: registered.length,
              status: statuses.group.status
            },
            sequence: outboxSeq
          },
          { ...context, ...tx }
        );
      }
      if (!context.purchaseModels || context.auditModel) {
        await writeAudit(
          {
            eventType: 'PURCHASE_ITEMS_REGISTERED',
            category: 'FINANCIAL',
            module: 'purchases',
            action: 'REGISTERED',
            actor: { type: context.actorType ?? 'EMPLOYEE', id: context.actorId },
            entity: { type: 'PurchaseGroup', id: groupId },
            result: 'SUCCESS',
            severity: 'INFO',
            metadataSafe: {
              registeredCount: registered.length,
              status: statuses.group.status,
              settledInvoices: settlements.length
            },
            requestId: context.requestId
          },
          { ...context, ...tx }
        );
      }

      return { registered, group: statuses.group, settlements };
    },
    context,
    context.transactionOptions
  );
}
export { recompute as recomputePurchaseStatuses };
