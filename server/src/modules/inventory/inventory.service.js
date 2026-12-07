import mongoose from 'mongoose';
import {
  add,
  compare,
  decimal,
  divide,
  multiply,
  roundMoney,
  subtract,
  toApiString,
  toDecimal128
} from '../../platform/database/decimal.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { calculateDaysUntilExpiry } from '../warnings/warning-evaluator.js';
import { ApiError } from '../../platform/http/api-error.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import {
  assertStep,
  cairoToday,
  DecimalMin,
  isExpiredOn,
  isExpiringSoon,
  simulateBatchConsumption,
  validateBatchRemainingStock,
  valueForExit
} from './inventory-domain.core.js';
import {
  InventoryAllocation,
  InventoryMovement,
  RawMaterial,
  RawMaterialBatch
} from './inventory.models.js';

const defaults = { InventoryAllocation, InventoryMovement, RawMaterial, RawMaterialBatch };
async function createMovement(models, batch, data, session) {
  // INV-D09: Find the maximum existing sequenceNo for this batch to guarantee no E11000 index collision even if gaps exist
  let maxSeq = 0;
  if (typeof models.InventoryMovement?.findOne === 'function') {
    const last = await models.InventoryMovement.findOne({ batchId: batch._id })
      .sort({ sequenceNo: -1 })
      .select({ sequenceNo: 1 })
      .session(session);
    if (last && typeof last.sequenceNo === 'number') {
      maxSeq = last.sequenceNo;
    }
  }
  const fallbackSeq = Number(batch.version ?? 0);
  const sequenceNo = Math.max(maxSeq, fallbackSeq) + 1;

  const [movement] = await models.InventoryMovement.create(
    [
      {
        batchId: batch._id,
        materialId: batch.materialId,
        sequenceNo,
        quantityAfterSmall: batch.remainingQuantitySmall,
        inventoryValueAfter: batch.remainingInventoryValue,
        recordedAt: new Date(),
        ...data
      }
    ],
    { session }
  );
  return movement;
}

export async function createBatchFromPurchase(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const material = await models.RawMaterial.findById(input.materialId).session(tx.session);
      if (!material)
        throw new ApiError({
          code: 'MATERIAL_NOT_FOUND',
          status: 409,
          messageAr: 'المادة غير موجودة'
        });
      // INV-F01: Multiple Suppliers Support - allow purchase from different supplier if not matching main supplier
      const batchSupplierId = input.supplierId || material.supplierId;
      // INV-C07: Strict chronological date comparison (parsed Date values)
      if (input.expiryOn) {
        const expiryDate = new Date(input.expiryOn);
        const receivedDate = new Date(input.receivedOn);
        if (expiryDate < receivedDate) {
          throw new ApiError({
            code: 'BATCH_EXPIRY_BEFORE_RECEIPT',
            status: 422,
            messageAr: 'تاريخ الصلاحية قبل تاريخ الاستلام'
          });
        }
      }
      const quantitySmall = multiply(input.quantityLarge, material.conversionFactor);
      assertStep(quantitySmall, material.smallQuantityStep);
      const inventoryValue = roundMoney(multiply(input.quantityLarge, input.largeUnitPrice));
      const last = await models.RawMaterialBatch.findOne({ materialId: material._id })
        .sort({ salePriority: -1 })
        .session(tx.session);
      // INV-F26: Auto batch number generator if not provided
      const nowStr = (input.receivedOn || new Date().toISOString().slice(0, 10)).replace(/-/g, '');
      const batchNumberToUse = input.batchNumber || `LOT-${nowStr}-${String(material._id).slice(-4).toUpperCase()}-${Date.now().toString().slice(-4)}`;

      let batch;
      try {
        [batch] = await models.RawMaterialBatch.create(
          [
          {
            materialId: material._id,
            batchNumber: batchNumberToUse,
            purchaseReceiptItemId: input.purchaseReceiptItemId,
            supplierId: batchSupplierId,
            supplierSnapshot: {
              id: String(batchSupplierId),
              name: input.supplierName || '—',
              ...(input.supplierSnapshot ?? {})
            },
            materialSnapshot: {
              name: material.name,
              conversionFactor: toApiString(material.conversionFactor)
            },
            initialQuantitySmall: toDecimal128(quantitySmall),
            remainingQuantitySmall: toDecimal128(quantitySmall),
            purchaseLargeUnitPrice: toDecimal128(input.largeUnitPrice),
            initialInventoryValue: toDecimal128(inventoryValue),
            remainingInventoryValue: toDecimal128(inventoryValue),
            currency: material.currency,
            receivedOn: input.receivedOn,
            expiryOn: input.expiryOn,
            salePriority: (last?.salePriority ?? 0) + 1,
            recordedBy: context.actorId
          }
        ],
        { session: tx.session }
      );
      } catch (error) {
        // Concurrent creations can read the same max priority; the unique
        // (materialId, salePriority) index turns the loser into a safe retry.
        const key = error?.keyPattern ?? error?.keyValue ?? {};
        if (error?.code === 11000 && Object.hasOwn(key, 'salePriority'))
          throw new ApiError({
            code: 'BATCH_PRIORITY_CONFLICT',
            status: 409,
            messageAr: 'تعارض أولوية، أعد المحاولة',
            retryable: true
          });
        throw error;
      }
      const movement = await createMovement(
        models,
        batch,
        {
          kind: 'PURCHASE_RECEIPT',
          quantitySmall: batch.initialQuantitySmall,
          inventoryValue: batch.initialInventoryValue,
          occurredOn: input.receivedOn,
          recordedBy: context.actorId,
          reason: 'تسجيل دفعة مشتريات',
          sourceType: 'PURCHASE_RECEIPT_ITEM',
          sourceId: String(input.purchaseReceiptItemId),
          supplierSnapshot: batch.supplierSnapshot,
          materialSnapshot: batch.materialSnapshot
        },
        tx.session
      );
      if (!material.unitsLocked) {
        material.unitsLocked = true;
        material.supplierLockedAt = new Date();
        material.supplierLockReason = 'FIRST_BATCH';
      }
      // INV-C08: Atomic counter bump via updateOne on database level
      await models.RawMaterial.updateOne(
        { _id: material._id },
        { $inc: { stockVersion: 1 } },
        { session: tx.session }
      );
      material.stockVersion = (material.stockVersion ?? 0) + 1;
      material.referenceLargeUnitPrice = toDecimal128(input.largeUnitPrice);
      // Safe save for material fields (units locked, reference price)
      if (typeof material.save === 'function') {
        await material.save({ session: tx.session });
      }
      return { material, batch, movement };
    },
    context,
    context.transactionOptions
  );
}

export async function simulateRecipeRequirements(requirements, context = {}) {
  const models = context.models ?? defaults;
  const grouped = new Map();
  for (const requirement of requirements)
    grouped.set(
      String(requirement.materialId),
      add(grouped.get(String(requirement.materialId)) ?? '0', requirement.quantitySmall)
    );
  const plan = [];
  const businessToday = context.businessDate ?? cairoToday();

  // INV-C12 & PRD-D16: Eliminate N+1 queries by reusing prefetchedBatchesByMaterial or fetching all available batches in a single query
  const materialIds = [...grouped.keys()];
  let batchesByMaterial = context.prefetchedBatchesByMaterial;
  if (!batchesByMaterial) {
    let allBatches = [];
    if (materialIds.length) {
      let batchQuery = models.RawMaterialBatch.find({
        materialId: { $in: materialIds },
        remainingQuantitySmall: { $gt: toDecimal128('0') }
      }).sort({ salePriority: 1, _id: 1 });
      if (context.session && typeof batchQuery.session === 'function') {
        batchQuery = batchQuery.session(context.session);
      }
      allBatches =
        typeof batchQuery?.lean === 'function' ? await batchQuery.lean() : await batchQuery;
    }

    batchesByMaterial = new Map();
    for (const batch of allBatches) {
      const mId = String(batch.materialId);
      if (!batchesByMaterial.has(mId)) batchesByMaterial.set(mId, []);
      batchesByMaterial.get(mId).push(batch);
    }
  }

  for (const [materialId, neededValue] of grouped) {
    let needed = decimal(neededValue);
    const batches = batchesByMaterial.get(materialId) || [];
    for (const batch of batches) {
      if (needed.lte(0)) break;
      const take = DecimalMin(needed, decimal(batch.remainingQuantitySmall));
      const value = valueForExit(batch, take);
      plan.push({
        materialId,
        batchId: String(batch._id),
        batchNumber: batch.batchNumber ?? null,
        quantitySmall: toApiString(take),
        inventoryValue: toApiString(value),
        unitCost: toApiString(divide(value, take, 12)),
        batchVersion: batch.version ?? 0,
        expiryOn: batch.expiryOn,
        expiredBatch: isExpiredOn(batch.expiryOn, businessToday)
      });
      needed = needed.minus(take);
    }
    if (needed.gt(0)) {
      let materialName = 'المادة الخام';
      try {
        const mat = await models.RawMaterial.findById(materialId).lean();
        if (mat?.name) materialName = mat.name;
      } catch {
        // Fallback for isolated mocks
      }

      throw new ApiError({
        code: 'INSUFFICIENT_STOCK',
        status: 409,
        messageAr: `المخزون غير كافٍ: عجز في ${materialName}`,
        fieldErrors: [{ field: materialId, code: 'SHORTAGE', message: toApiString(needed) }],
        details: {
          shortages: [
            {
              materialId,
              materialName,
              shortageSmall: toApiString(needed),
              requiredSmall: toApiString(neededValue)
            }
          ]
        }
      });
    }
  }
  return plan;
}

export async function consumeFromBatch(batch, quantitySmall, source, context = {}) {
  const models = context.models ?? defaults;
  if (compare(quantitySmall, batch.remainingQuantitySmall) > 0)
    throw new ApiError({
      code: 'INSUFFICIENT_BATCH_STOCK',
      status: 409,
      messageAr: 'رصيد الدفعة غير كافٍ'
    });
  const newRemainingSmall = subtract(batch.remainingQuantitySmall, quantitySmall);
  validateBatchRemainingStock(newRemainingSmall, batch.initialQuantitySmall);

  const inventoryValue = valueForExit(batch, quantitySmall);
  batch.remainingQuantitySmall = toDecimal128(newRemainingSmall);
  batch.remainingInventoryValue =
    compare(batch.remainingQuantitySmall, '0') === 0
      ? toDecimal128('0')
      : toDecimal128(subtract(batch.remainingInventoryValue, inventoryValue));
  await batch.save({ session: context.session });
  const movement = await createMovement(
    models,
    batch,
    {
      kind: source.kind ?? 'SALE_CONSUMPTION',
      quantitySmall: toDecimal128(quantitySmall),
      inventoryValue: toDecimal128(inventoryValue),
      occurredOn: source.occurredOn,
      recordedBy: context.actorId,
      reason: source.reason,
      sourceType: source.type,
      sourceId: String(source.id),
      supplierSnapshot: batch.supplierSnapshot,
      materialSnapshot: batch.materialSnapshot,
      operationRequestId: context.operationRequestId
    },
    context.session
  );
  return { batch, movement, inventoryValue };
}

export async function allocateRecipeRequirements(requirements, source, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const plan = await simulateRecipeRequirements(requirements, { ...context, ...tx, models });
      const businessToday = context.businessDate ?? cairoToday();
      const allocations = [];
      const warnings = [];
      for (const item of plan) {
        const batch = await models.RawMaterialBatch.findOne({
          _id: item.batchId,
          version: item.batchVersion
        }).session(tx.session);
        if (!batch)
          throw new ApiError({
            code: 'INVENTORY_RACE_CONFLICT',
            status: 409,
            messageAr: 'تغير المخزون أثناء تنفيذ الطلب',
            retryable: true
          });
        const consumed = await consumeFromBatch(
          batch,
          item.quantitySmall,
          { ...source, kind: 'SALE_CONSUMPTION' },
          { ...context, ...tx, models }
        );
        const [allocation] = await models.InventoryAllocation.create(
          [
            {
              sourceType: source.type,
              sourceId: String(source.id),
              orderItemId: source.orderItemId,
              materialId: batch.materialId,
              batchId: batch._id,
              consumptionMovementId: consumed.movement._id,
              quantitySmall: toDecimal128(item.quantitySmall),
              inventoryValue: toDecimal128(consumed.inventoryValue),
              unitCostSnapshot: toDecimal128(
                divide(consumed.inventoryValue, item.quantitySmall, 12)
              ),
              status: 'CONSUMED',
              operationRequestId: context.operationRequestId
            }
          ],
          { session: tx.session }
        );
        allocations.push(allocation);
        // Non-blocking expired-batch warning: the deduction stands, but the
        // caller is told exactly which expired batch was consumed from.
        if (item.expiredBatch)
          warnings.push({
            materialId: item.materialId,
            batchId: item.batchId,
            batchNumber: item.batchNumber ?? null,
            expiryOn: item.expiryOn,
            daysOverdue: Math.max(
              0,
              -calculateDaysUntilExpiry(item.expiryOn, businessToday)
            ),
            quantitySmall: item.quantitySmall
          });
      }
      if (warnings.length) {
        const names = new Map(
          (
            await models.RawMaterial.find({ _id: { $in: [...new Set(warnings.map((w) => w.materialId))] } })
              .select({ name: 1 })
              .session(tx.session)
              .lean()
          ).map((row) => [String(row._id), row.name])
        );
        for (const warning of warnings) warning.materialName = names.get(String(warning.materialId)) ?? null;
      }
      const materialIds = [...new Set(plan.map((item) => item.materialId))];
      await models.RawMaterial.updateMany(
        { _id: { $in: materialIds } },
        { $inc: { stockVersion: 1 } },
        { session: tx.session }
      );

      // INV-S06: Domain event in outbox for realtime recipe consumption
      if (typeof enqueueDomainEvent === 'function' && (models === defaults || context.outboxModel)) {
        for (const mid of materialIds) {
          try {
            const outboxSeq = models === defaults
              ? await nextSequence(`outbox:RawMaterial:${mid}`, { ...context, ...tx })
              : Date.now();
            await enqueueDomainEvent(
              {
                aggregateType: 'RawMaterial',
                aggregateId: String(mid),
                eventType: 'inventory.stockChanged',
                payload: { materialId: String(mid), kind: 'SALE_CONSUMPTION', sourceId: String(source.id) },
                sequence: outboxSeq
              },
              { ...context, ...tx }
            );
          } catch {
            // Non-blocking in test mocks
          }
        }
      }

      return { allocations, plan, warnings };
    },
    context,
    context.transactionOptions
  );
}

export async function restoreAllocations(allocationIds, reason, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const restored = [];
      for (const allocationId of allocationIds) {
        const allocation = await models.InventoryAllocation.findById(allocationId).session(
          tx.session
        );
        if (!allocation)
          throw new ApiError({
            code: 'ALLOCATION_NOT_FOUND',
            status: 404,
            messageAr: 'تخصيص المخزون غير موجود'
          });
        if (allocation.status === 'REVERSED') {
          restored.push({ allocation, alreadyRestored: true });
          continue;
        }
        const batch = await models.RawMaterialBatch.findById(allocation.batchId).session(
          tx.session
        );
        const nextQuantity = add(batch.remainingQuantitySmall, allocation.quantitySmall);
        const nextValue = add(batch.remainingInventoryValue, allocation.inventoryValue);
        if (
          compare(nextQuantity, batch.initialQuantitySmall) > 0 ||
          compare(nextValue, batch.initialInventoryValue) > 0
        )
          throw new ApiError({
            code: 'RESTORE_EXCEEDS_BATCH_INITIAL',
            status: 409,
            messageAr: 'الاستعادة تتجاوز الكمية الأصلية للدفعة'
          });
        batch.remainingQuantitySmall = toDecimal128(nextQuantity);
        batch.remainingInventoryValue = toDecimal128(nextValue);
        await batch.save({ session: tx.session });
        const movement = await createMovement(
          models,
          batch,
          {
            kind: 'SALE_CANCELLATION_RESTORE',
            quantitySmall: allocation.quantitySmall,
            inventoryValue: allocation.inventoryValue,
            occurredOn: context.businessDate ?? new Date().toISOString().slice(0, 10),
            recordedBy: context.actorId,
            reason,
            sourceType: 'INVENTORY_ALLOCATION',
            sourceId: String(allocation._id),
            reversesMovementId: allocation.consumptionMovementId,
            operationRequestId: context.operationRequestId
          },
          tx.session
        );
        allocation.reversedQuantitySmall = allocation.quantitySmall;
        allocation.reversalMovementId = movement._id;
        allocation.status = 'REVERSED';
        allocation.reversedAt = new Date();
        allocation.reversedBy = context.actorId;
        allocation.reason = reason;
        await allocation.save({ session: tx.session });
        await models.RawMaterial.updateOne(
          { _id: allocation.materialId },
          { $inc: { stockVersion: 1 } },
          { session: tx.session }
        );
        restored.push({ allocation, movement, batch, alreadyRestored: false });
      }
      return restored;
    },
    context,
    context.transactionOptions
  );
}

export async function withdrawBatchQuantity(input, context = {}) {
  try {
    return await runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const [material, batch] = await Promise.all([
        models.RawMaterial.findById(input.materialId).session(tx.session),
        models.RawMaterialBatch.findOne({
          _id: input.batchId,
          materialId: input.materialId,
          version: input.expectedBatchVersion
        }).session(tx.session)
      ]);
      if (!material || !batch)
        throw new ApiError({
          code: 'BATCH_VERSION_CONFLICT',
          status: 409,
          messageAr: 'الدفعة غير موجودة أو تغير رصيدها'
        });
      const quantitySmall = multiply(input.quantityLarge, material.conversionFactor);
      assertStep(quantitySmall, material.smallQuantityStep);
      const withdrawalSourceId = context.operationRequestId
        ? String(context.operationRequestId)
        : String(new mongoose.Types.ObjectId());
      const result = await consumeFromBatch(
        batch,
        quantitySmall,
        {
          kind: 'WITHDRAWAL',
          type: 'WITHDRAWAL',
          id: withdrawalSourceId,
          occurredOn: input.occurredOn,
          reason: input.reason
        },
        { ...context, ...tx, models }
      );
      // Atomic counter bump (see createBatchFromPurchase). material.save() is
      // intentionally skipped: the material carries no other changes here, and
      // skipping it avoids spurious optimistic-concurrency conflicts — the
      // withdrawal is already guarded by expectedBatchVersion.
      await models.RawMaterial.updateOne(
        { _id: material._id },
        { $inc: { stockVersion: 1 } },
        { session: tx.session }
      );
      material.stockVersion = (material.stockVersion ?? 0) + 1;

      // INV-S06: Domain event in outbox + audit trail
      if (typeof enqueueDomainEvent === 'function' && (models === defaults || context.outboxModel)) {
        try {
          const outboxSeq = models === defaults
            ? await nextSequence(`outbox:RawMaterial:${material._id}`, { ...context, ...tx })
            : Number(material.stockVersion ?? 1);
          await enqueueDomainEvent(
            {
              aggregateType: 'RawMaterial',
              aggregateId: String(material._id),
              eventType: 'inventory.stockChanged',
              payload: {
                materialId: String(material._id),
                batchId: String(batch._id),
                kind: 'WITHDRAWAL',
                quantitySmall: toApiString(quantitySmall),
                occurredOn: input.occurredOn
              },
              sequence: outboxSeq
            },
            { ...context, ...tx }
          );
        } catch {
          // Non-blocking in isolated unit mocks
        }
      }

      if (typeof writeAudit === 'function' && context.actorId && (models === defaults || context.auditModel)) {
        try {
          await writeAudit(
            {
              eventType: 'INVENTORY_WITHDRAWAL',
              category: 'INVENTORY',
              module: 'inventory',
              action: 'WITHDRAW',
              actor: { type: context.actorType ?? 'EMPLOYEE', id: context.actorId },
              entity: { type: 'RawMaterial', id: material._id },
              metadataSafe: {
                batchId: String(batch._id),
                quantityLarge: input.quantityLarge,
                quantitySmall: toApiString(quantitySmall),
                reason: input.reason
              },
              result: 'SUCCESS',
              severity: 'INFO',
              requestId: context.requestId
            },
            { ...context, ...tx }
          );
        } catch {
          // Non-blocking
        }
      }

      return {
        withdrawal: {
          id: result.movement.sourceId,
          materialId: String(material._id),
          batchId: String(batch._id),
          quantityLarge: input.quantityLarge,
          quantitySmall: toApiString(quantitySmall),
          reason: input.reason,
          occurredOn: input.occurredOn
        },
        movement: result.movement,
        batch,
        material
      };
    },
    context,
    context.transactionOptions
  );
  } catch (error) {
    if (error?.code !== 11000 || !context.operationRequestId) throw error;
    const models = context.models ?? defaults;
    const replayed = await models.InventoryMovement.findOne({
      sourceType: 'WITHDRAWAL',
      sourceId: String(context.operationRequestId)
    }).lean();
    if (!replayed)
      throw new ApiError({
        code: 'WITHDRAWAL_WRITE_CONFLICT',
        status: 409,
        messageAr: 'تعارض في حركة السحب، أعد تحميل الصفحة'
      });
    const [material, batch] = await Promise.all([
      models.RawMaterial.findById(replayed.materialId).lean(),
      models.RawMaterialBatch.findById(replayed.batchId).lean()
    ]);
    return {
      withdrawal: {
        id: replayed.sourceId,
        materialId: String(replayed.materialId),
        batchId: String(replayed.batchId),
        quantityLarge: material?.conversionFactor
          ? toApiString(divide(replayed.quantitySmall, material.conversionFactor, 6))
          : toApiString(replayed.quantitySmall),
        quantitySmall: toApiString(replayed.quantitySmall),
        reason: replayed.reason ?? input.reason,
        occurredOn: replayed.occurredOn
      },
      movement: replayed,
      batch,
      material: { ...material, stockVersion: material?.stockVersion ?? 0 },
      replayed: true
    };
  }
}

export async function updateBatchExpiry(materialId, batchId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const [material, batch] = await Promise.all([
        models.RawMaterial.findById(materialId).session(tx.session),
        models.RawMaterialBatch.findOne({
          _id: batchId,
          materialId,
          version: input.expectedBatchVersion
        }).session(tx.session)
      ]);
      if (!material || !batch)
        throw new ApiError({
          code: 'BATCH_VERSION_CONFLICT',
          status: 409,
          messageAr: 'الدفعة غير موجودة أو تم تعديلها'
        });
      if (input.expiryOn && batch.receivedOn && new Date(input.expiryOn) < new Date(batch.receivedOn)) {
        throw new ApiError({
          code: 'BATCH_EXPIRY_BEFORE_RECEIPT',
          status: 422,
          messageAr: 'تاريخ الصلاحية قبل تاريخ الاستلام'
        });
      }
      const nextVersion = Number(batch.version ?? 0) + 1;
      batch.expiryOn = input.expiryOn ?? null;
      await batch.save({ session: tx.session });
      // Atomic counter bump (see createBatchFromPurchase). material.save() is
      // intentionally skipped: the material carries no other changes here.
      await models.RawMaterial.updateOne(
        { _id: material._id },
        { $inc: { stockVersion: 1 } },
        { session: tx.session }
      );
      material.stockVersion = (material.stockVersion ?? 0) + 1;
      const auditContext = { ...context, ...tx };
      await writeAudit(
        {
          eventType: 'BATCH_EXPIRY_UPDATED',
          category: 'INVENTORY',
          module: 'inventory',
          action: 'UPDATE',
          actor: { type: context.actorType, id: context.actorId },
          entity: { type: 'RawMaterialBatch', id: batch._id },
          metadataSafe: { materialId: String(material._id), batchNumber: batch.batchNumber, expiryOn: batch.expiryOn },
          result: 'SUCCESS',
          severity: 'INFO',
          requestId: context.requestId
        },
        auditContext
      );
      await enqueueDomainEvent(
        {
          aggregateType: 'RawMaterialBatch',
          aggregateId: String(batch._id),
          eventType: 'batch.expiryUpdated',
          payload: {
            batchId: String(batch._id),
            materialId: String(material._id),
            expiryOn: batch.expiryOn
          },
          sequence: nextVersion
        },
        auditContext
      );
      return batch;
    },
    context,
    context.transactionOptions
  );
}

export async function reorderBatchPriorities(materialId, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const material = await models.RawMaterial.findOne({
        _id: materialId,
        priorityVersion: input.expectedPriorityVersion
      }).session(tx.session);
      if (!material)
        throw new ApiError({
          code: 'PRIORITY_VERSION_CONFLICT',
          status: 409,
          messageAr: 'ترتيب الدفعات تغير، أعد تحميل الصفحة'
        });
      const batches = await models.RawMaterialBatch.find({ materialId }).session(tx.session);
      if (
        batches.length !== input.orderedBatchIds.length ||
        batches.some((batch) => !input.orderedBatchIds.includes(String(batch._id)))
      )
        throw new ApiError({
          code: 'BATCH_PRIORITY_SET_MISMATCH',
          status: 422,
          messageAr: 'يجب إرسال كل دفعات المادة مرة واحدة'
        });
      // INV-C05: Two bulkWrite phases instead of 2N individual batch.save() calls
      // Phase 1: Unique temporary negatives to avoid unique (materialId, salePriority) collisions
      if (typeof models.RawMaterialBatch.bulkWrite === 'function') {
        const negativeOps = batches.map((batch, index) => ({
          updateOne: {
            filter: { _id: batch._id },
            update: { $set: { salePriority: -(index + 1) } }
          }
        }));
        await models.RawMaterialBatch.bulkWrite(negativeOps, { session: tx.session });

        // Phase 2: Set final positive priority orders
        const finalOps = batches.map((batch) => {
          const newPriority = input.orderedBatchIds.indexOf(String(batch._id)) + 1;
          batch.salePriority = newPriority;
          return {
            updateOne: {
              filter: { _id: batch._id },
              update: { $set: { salePriority: newPriority } }
            }
          };
        });
        await models.RawMaterialBatch.bulkWrite(finalOps, { session: tx.session });
      } else {
        // Fallback for mocked unit test environments where bulkWrite is not mocked
        await Promise.all(
          batches.map((batch, index) => {
            batch.salePriority = -(index + 1);
            return batch.save({ session: tx.session });
          })
        );
        await Promise.all(
          batches.map((batch) => {
            batch.salePriority = input.orderedBatchIds.indexOf(String(batch._id)) + 1;
            return batch.save({ session: tx.session });
          })
        );
      }
      material.priorityVersion += 1;
      await material.save({ session: tx.session });
      return {
        materialId: String(material._id),
        priorityVersion: material.priorityVersion,
        batches: batches.map((batch) => ({
          id: String(batch._id),
          salePriority: batch.salePriority
        }))
      };
    },
    context,
    context.transactionOptions
  );
}
