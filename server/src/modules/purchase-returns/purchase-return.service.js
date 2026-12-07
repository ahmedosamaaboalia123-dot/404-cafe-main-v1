import { DateTime } from 'luxon';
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
import { nextSequence } from '../../platform/database/sequence.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { ApiError } from '../../platform/http/api-error.js';
import {
  consumeFromBatch,
  InventoryMovement,
  RawMaterial,
  RawMaterialBatch
} from '../inventory/inventory.public-service.js';
import { SupplierAccount, SupplierAccountEntry } from '../suppliers/supplier.models.js';
import {
  collectReceivable,
  payDebt,
  recordDebt,
  recordReceivable
} from '../suppliers/supplier.service.js';
import { invalidateWarningsCache } from '../warnings/warning.public-service.js';
import { returnDto, returnItemDto, returnMovementDto } from './purchase-return.dtos.js';
import { PurchaseReturn, PurchaseReturnItem } from './purchase-return.models.js';
const defaults = {
  InventoryMovement,
  PurchaseReturn,
  PurchaseReturnItem,
  RawMaterial,
  RawMaterialBatch
};
export const HIGH_VALUE_RETURN_THRESHOLD = '5000';
const exitValue = (batch, quantity) =>
  compare(quantity, batch.remainingQuantitySmall) === 0
    ? decimal(batch.remainingInventoryValue)
    : roundMoney(
        multiply(divide(batch.remainingInventoryValue, batch.remainingQuantitySmall, 12), quantity)
      );
export async function validateReturnItems(inputs, context = {}) {
  const m = context.returnModels ?? defaults;
  const ids = inputs.map((i) => String(i.batchId));
  if (new Set(ids).size !== ids.length)
    throw new ApiError({
      code: 'DUPLICATE_RETURN_BATCH',
      status: 422,
      messageAr: 'الدفعة مكررة في المرتجع'
    });
  const batches = await m.RawMaterialBatch.find({ _id: { $in: ids } }).session(context.session);
  if (batches.length !== ids.length)
    throw new ApiError({
      code: 'RETURN_BATCH_NOT_FOUND',
      status: 404,
      messageAr: 'إحدى الدفعات غير موجودة'
    });

  // RET-13: Enforce single supplier per return document
  const supplierIds = new Set(
    batches
      .map((b) => (b.supplierId ? String(b.supplierId) : b.supplierSnapshot?.id ? String(b.supplierSnapshot.id) : null))
      .filter(Boolean)
  );
  if (supplierIds.size > 1) {
    throw new ApiError({
      code: 'RETURN_MULTIPLE_SUPPLIERS_FORBIDDEN',
      status: 422,
      messageAr: 'لا يمكن جمع دفعات من موردين مختلفين في إذن مرتجع واحد'
    });
  }
  if (context.supplierId && supplierIds.size === 1 && !supplierIds.has(String(context.supplierId))) {
    throw new ApiError({
      code: 'RETURN_SUPPLIER_MISMATCH',
      status: 422,
      messageAr: 'إحدى الدفعات لا تتبع المورد المحدد لإذن المرتجع'
    });
  }

  // RET-14: Chronological validation for returnDate vs future and batch receipt date
  if (context.returnDate) {
    const todayCairo = DateTime.now().setZone('Africa/Cairo').toISODate();
    if (context.returnDate > todayCairo) {
      throw new ApiError({
        code: 'RETURN_DATE_IN_FUTURE',
        status: 422,
        messageAr: 'تاريخ المرتجع لا يمكن أن يكون في المستقبل'
      });
    }
  }

  const materials = await m.RawMaterial.find({
    _id: { $in: [...new Set(batches.map((b) => String(b.materialId)))] }
  }).session(context.session);
  const materialMap = new Map(materials.map((v) => [String(v._id), v]));
  return inputs.map((input) => {
    const batch = batches.find((v) => String(v._id) === String(input.batchId));
    if ((batch.version ?? 0) !== input.expectedBatchVersion)
      throw new ApiError({
        code: 'RETURN_BATCH_VERSION_CONFLICT',
        status: 409,
        messageAr: 'رصيد إحدى الدفعات تغير'
      });
    if (context.returnDate && batch.receivedOn && context.returnDate < String(batch.receivedOn).slice(0, 10)) {
      throw new ApiError({
        code: 'RETURN_DATE_BEFORE_RECEIPT',
        status: 422,
        messageAr: 'تاريخ المرتجع لا يمكن أن يسبق تاريخ استلام الدفعة الأصلي'
      });
    }
    const material = materialMap.get(String(batch.materialId));
    if (!material)
      throw new ApiError({
        code: 'RETURN_MATERIAL_NOT_FOUND',
        status: 409,
        messageAr: 'مادة الدفعة غير موجودة'
      });
    const quantitySmall = multiply(input.quantityLarge, material.conversionFactor);
    // RET-05: Guard against Over-Return vs remaining stock and original purchase batch quantity
    if (compare(quantitySmall, batch.remainingQuantitySmall) > 0)
      throw new ApiError({
        code: 'RETURN_EXCEEDS_BATCH_STOCK',
        status: 409,
        messageAr: 'كمية المرتجع أكبر من رصيد الدفعة'
      });
    if (batch.initialQuantitySmall && compare(quantitySmall, batch.initialQuantitySmall) > 0)
      throw new ApiError({
        code: 'RETURN_EXCEEDS_ORIGINAL_PURCHASE',
        status: 409,
        messageAr: 'كمية المرتجع تتجاوز الكمية المشتراة الأصلية في الفاتورة'
      });
    if (!decimal(quantitySmall).mod(decimal(material.smallQuantityStep)).isZero())
      throw new ApiError({
        code: 'RETURN_QUANTITY_STEP_MISMATCH',
        status: 422,
        messageAr: 'كمية المرتجع لا تطابق خطوة المادة'
      });
    const value = exitValue(batch, quantitySmall);
    return {
      input,
      batch,
      material,
      quantitySmall,
      value,
      unitCost: divide(value, quantitySmall, 12)
    };
  });
}
export async function createPurchaseReturn(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const m = context.returnModels ?? defaults;
      const plan = await validateReturnItems(input.items, {
        ...context,
        ...tx,
        returnModels: m,
        returnDate: input.returnDate,
        supplierId: input.supplierId
      });
      const seq = await nextSequence('purchase-return', { ...context, ...tx });
      const total = plan.reduce((sum, row) => decimal(sum).plus(row.value), '0');

      // RET-09: Restocking fee and netRefundValue calculation
      const restockingFeeStr = String(input.restockingFee || '0').trim() || '0';
      if (compare(restockingFeeStr, total) > 0) {
        throw new ApiError({
          code: 'RESTOCKING_FEE_EXCEEDS_TOTAL',
          status: 422,
          messageAr: 'رسوم إعادة التخزين لا يمكن أن تتجاوز إجمالي قيمة المرتجع'
        });
      }
      const netRefund = subtract(total, restockingFeeStr);
      // RET-D11: Calculate accounting priceVariance between inventory cost and net return value
      const headerPriceVariance = subtract(total, netRefund);

      // RET-13: Populate header supplierId and supplierSnapshot from validated single supplier
      const firstBatch = plan[0]?.batch;
      const resolvedSupplierId = input.supplierId ?? firstBatch?.supplierId ?? firstBatch?.supplierSnapshot?.id ?? null;
      const resolvedSupplierSnapshot = firstBatch?.supplierSnapshot ?? (resolvedSupplierId ? { id: String(resolvedSupplierId) } : null);

      const status = input.status ?? 'RETURNED';
      if (status === 'VOIDED' || status === 'REJECTED') {
        throw new ApiError({
          code: 'INVALID_RETURN_STATUS',
          status: 422,
          messageAr: 'لا يمكن إنشاء مرتجع مباشرة بحالة ملغي أو مرفوض'
        });
      }
      const settlementType = input.settlementType ?? 'DEBT_DEDUCTION';
      const refundMethod = input.refundMethod ?? (settlementType === 'CASH_REFUND' ? 'CASH' : 'CREDIT_NOTE');
      // RET-12: High-value return detection for forensic audit tracking
      const highValueThreshold = String(context.highValueReturnThreshold ?? HIGH_VALUE_RETURN_THRESHOLD);
      const isHighValueReturn = compare(total, highValueThreshold) >= 0;

      const [header] = await m.PurchaseReturn.create(
        [
          {
            returnNo: `RET-${String(seq).padStart(6, '0')}`,
            status,
            returnDate: input.returnDate,
            supplierId: resolvedSupplierId,
            supplierSnapshot: resolvedSupplierSnapshot,
            deductFromSupplierBalance: settlementType === 'DEBT_DEDUCTION',
            settlementType,
            refundMethod,
            itemCount: plan.length,
            totalInventoryValue: toDecimal128(total),
            totalReturnValue: toDecimal128(netRefund),
            restockingFee: toDecimal128(restockingFeeStr),
            netRefundValue: toDecimal128(netRefund),
            priceVariance: toDecimal128(headerPriceVariance),
            vendorCreditNoteRef: input.vendorCreditNoteRef ?? null,
            rmaNumber: input.rmaNumber ?? null,
            isHighValueReturn,
            notes: input.notes,
            createdBy: context.actorId,
            returnedBy: context.actorId,
            operationRequestId: context.operationRequestId
          }
        ],
        { session: tx.session }
      );
      const itemRows = plan.map((row) => ({
        _id: new mongoose.Types.ObjectId(),
        returnId: header._id,
        materialId: row.material._id,
        batchId: row.batch._id,
        purchaseItemId: row.batch.purchaseReceiptItemId,
        materialSnapshot: row.batch.materialSnapshot ?? { name: row.material.name },
        batchSnapshot: {
          id: String(row.batch._id),
          batchNumber: row.batch.batchNumber,
          receivedOn: row.batch.receivedOn,
          expiryOn: row.batch.expiryOn
        },
        supplierSnapshot: row.batch.supplierSnapshot ?? { id: String(row.batch.supplierId) },
        quantityLarge: toDecimal128(row.input.quantityLarge),
        quantitySmall: toDecimal128(row.quantitySmall),
        unitCostSnapshot: toDecimal128(row.unitCost),
        totalInventoryValue: toDecimal128(row.value),
        priceVariance: toDecimal128(row.input.priceVariance ?? '0'),
        reasonCode: row.input.reasonCode ?? 'OTHER',
        reason: row.input.reason,
        createdBy: context.actorId
      }));
      const movements = [];
      for (let index = 0; index < plan.length; index += 1) {
        const row = plan[index],
          item = itemRows[index];
        const consumed = await consumeFromBatch(
          row.batch,
          row.quantitySmall,
          {
            kind: 'PURCHASE_RETURN',
            type: 'PURCHASE_RETURN_ITEM',
            id: item._id,
            occurredOn: input.returnDate,
            reason: row.input.reason
          },
          {
            ...context,
            ...tx,
            models: { ...context.inventoryModels, InventoryMovement: m.InventoryMovement }
          }
        );
        item.movementId = consumed.movement._id;
        movements.push(consumed.movement);
      }
      // RET-C13: Batch update stockVersion for affected materials instead of updating inside the loop
      const uniqueMaterialIds = [...new Set(plan.map((row) => String(row.material._id)))];
      if (typeof m.RawMaterial.updateMany === 'function') {
        await m.RawMaterial.updateMany(
          { _id: { $in: uniqueMaterialIds } },
          { $inc: { stockVersion: 1 } },
          { session: tx.session }
        );
      } else if (typeof m.RawMaterial.updateOne === 'function') {
        for (const matId of uniqueMaterialIds) {
          await m.RawMaterial.updateOne(
            { _id: matId },
            { $inc: { stockVersion: 1 } },
            { session: tx.session }
          );
        }
      }
      const items = await m.PurchaseReturnItem.create(itemRows, { session: tx.session });

      // RET-01 & RET-02: Financial linkage with Supplier Account & Cash Drawer
      let financialSettlement = null;
      const shouldSettle =
        status === 'RETURNED' &&
        settlementType !== 'NONE' &&
        resolvedSupplierId &&
        compare(netRefund, '0') > 0 &&
        (context.supplierPort || !context.returnModels);

      if (shouldSettle) {
        const netRefundStr = toApiString(netRefund);
        const settlementCtx = { ...context, ...tx, operationRequestId: undefined };
        if (settlementType === 'DEBT_DEDUCTION') {
          const settleDebtFn = context.supplierPort?.settleReturnDebt ?? payDebt;
          const recFn = context.supplierPort?.recordReceivable ?? recordReceivable;
          try {
            financialSettlement = await settleDebtFn(
              resolvedSupplierId,
              {
                amount: netRefundStr,
                occurredOn: input.returnDate,
                paymentMethod: 'CREDIT_NOTE',
                origin: 'PURCHASE_RETURN',
                referenceNo: header.returnNo,
                notes: `خصم مرتجع مشتريات رقم ${header.returnNo} من مديونية المورد`
              },
              settlementCtx
            );
          } catch (err) {
            if (err?.code === 'PAYMENT_EXCEEDS_DEBT') {
              // If supplier has partial debt (0 < debt < netRefund), wipe debt cleanly first and record the remainder as receivable
              let remainingForReceivable = netRefundStr;
              if (!context.returnModels && !context.supplierPort) {
                const account = await SupplierAccount.findOne({ supplierId: resolvedSupplierId })
                  .select({ debtBalance: 1 })
                  .session(tx.session);
                const currentDebt = account?.debtBalance ? toApiString(account.debtBalance) : '0';
                if (compare(currentDebt, '0') > 0 && compare(currentDebt, netRefundStr) < 0) {
                  await settleDebtFn(
                    resolvedSupplierId,
                    {
                      amount: currentDebt,
                      occurredOn: input.returnDate,
                      paymentMethod: 'CREDIT_NOTE',
                      origin: 'PURCHASE_RETURN',
                      referenceNo: header.returnNo,
                      notes: `تسوية كامل مديونية المورد عبر مرتجع مشتريات رقم ${header.returnNo}`
                    },
                    settlementCtx
                  );
                  remainingForReceivable = toApiString(subtract(netRefundStr, currentDebt));
                }
              }
              financialSettlement = await recFn(
                resolvedSupplierId,
                {
                  amount: remainingForReceivable,
                  occurredOn: input.returnDate,
                  origin: 'PURCHASE_RETURN',
                  referenceNo: header.returnNo,
                  notes: `رصيد دائن (مستحقات مرتجع مشتريات رقم ${header.returnNo})`
                },
                settlementCtx
              );
            } else {
              throw err;
            }
          }
        } else if (settlementType === 'CASH_REFUND') {
          const recFn = context.supplierPort?.recordReceivable ?? recordReceivable;
          const collectFn = context.supplierPort?.collectReceivable ?? collectReceivable;
          await recFn(
            resolvedSupplierId,
            {
              amount: netRefundStr,
              occurredOn: input.returnDate,
              origin: 'PURCHASE_RETURN',
              referenceNo: header.returnNo,
              notes: `إثبات مستحقات مرتجع نقدي رقم ${header.returnNo}`
            },
            settlementCtx
          );
          financialSettlement = await collectFn(
            resolvedSupplierId,
            {
              amount: netRefundStr,
              occurredOn: input.returnDate,
              paymentMethod: refundMethod === 'CREDIT_NOTE' ? 'CASH' : refundMethod,
              origin: 'PURCHASE_RETURN',
              referenceNo: header.returnNo,
              notes: `تحصيل استرداد نقدي لمرتجع مشتريات رقم ${header.returnNo}`
            },
            settlementCtx
          );
        }
      }

      await writeAudit(
        {
          eventType: 'PURCHASE_RETURN_CREATED',
          category: 'FINANCIAL',
          module: 'purchase-returns',
          action: 'CREATED',
          actor: { type: context.actorType, id: context.actorId },
          entity: { type: 'PurchaseReturn', id: header._id },
          result: 'SUCCESS',
          severity: isHighValueReturn ? 'WARN' : 'INFO',
          metadataSafe: {
            itemCount: plan.length,
            totalInventoryValue: toApiString(total),
            netRefundValue: toApiString(netRefund),
            settlementType,
            returnDate: input.returnDate,
            isHighValueReturn,
            highValueThreshold,
            ...(isHighValueReturn ? { fraudFlag: 'HIGH_VALUE_RETURN_REVIEW' } : {})
          },
          requestId: context.requestId
        },
        { ...context, ...tx }
      );
      // RET-S04: Complete domain event state payload for purchase-return.created
      await enqueueDomainEvent(
        {
          aggregateType: 'PurchaseReturn',
          aggregateId: String(header._id),
          eventType: 'purchase-return.created',
          payload: {
            returnId: String(header._id),
            returnNo: header.returnNo,
            status: header.status,
            returnDate: header.returnDate,
            supplierId: resolvedSupplierId ? String(resolvedSupplierId) : null,
            itemCount: plan.length,
            totalInventoryValue: toApiString(total),
            restockingFee: toApiString(restockingFeeStr),
            netRefundValue: toApiString(netRefund),
            priceVariance: toApiString(headerPriceVariance),
            vendorCreditNoteRef: header.vendorCreditNoteRef ?? null,
            rmaNumber: header.rmaNumber ?? null,
            isHighValueReturn,
            settlementType,
            refundMethod,
            affectedMaterials: uniqueMaterialIds
          },
          sequence: 1
        },
        { ...context, ...tx }
      );
      // RET-S03: Settle/invalidate proactive warnings for returned batches/materials
      const notifyWarnings = context.warningsPort?.onBatchReturned ?? invalidateWarningsCache;
      notifyWarnings(uniqueMaterialIds);
      return {
        return: header,
        items,
        movements,
        financialSettlement,
        affectedMaterials: uniqueMaterialIds
      };
    },
    context,
    context.transactionOptions
  );
}
export async function voidPurchaseReturn(id, input = {}, context = {}) {
  return runInTransaction(
    async (tx) => {
      const m = context.returnModels ?? defaults;
      const header = await m.PurchaseReturn.findById(id).session?.(tx.session) ?? await m.PurchaseReturn.findById(id);
      if (!header) {
        throw new ApiError({
          code: 'PURCHASE_RETURN_NOT_FOUND',
          status: 404,
          messageAr: 'فاتورة المرتجع غير موجودة'
        });
      }
      if (header.status === 'VOIDED') {
        throw new ApiError({
          code: 'PURCHASE_RETURN_ALREADY_VOIDED',
          status: 409,
          messageAr: 'تم إلغاء هذا المرتجع بالفعل'
        });
      }
      if (input.expectedVersion !== undefined && (header.version ?? 0) !== input.expectedVersion) {
        throw new ApiError({
          code: 'PURCHASE_RETURN_VERSION_CONFLICT',
          status: 409,
          messageAr: 'تغيرت حالة المرتجع، أعد تحميل الصفحة'
        });
      }
      const occurredOn = DateTime.now().setZone('Africa/Cairo').toISODate();
      // RET-04: Reverse restorative inventory movements (PURCHASE_RETURN_RESTORE) when batch/item models are present
      const voidMovementIds = [];
      if (typeof m.PurchaseReturnItem?.find === 'function' && typeof m.RawMaterialBatch?.find === 'function') {
        const returnItems =
          (await m.PurchaseReturnItem.find({ returnId: header._id }).session?.(tx.session)) ??
          (await m.PurchaseReturnItem.find({ returnId: header._id })) ??
          [];
        if (returnItems.length > 0) {
          const batchIds = returnItems.map((it) => String(it.batchId));
          const batches =
            (await m.RawMaterialBatch.find({ _id: { $in: batchIds } }).session?.(tx.session)) ??
            (await m.RawMaterialBatch.find({ _id: { $in: batchIds } })) ??
            [];
          const batchMap = new Map(batches.map((b) => [String(b._id), b]));

          for (const item of returnItems) {
            const batch = batchMap.get(String(item.batchId));
            if (!batch) continue;
            const restoredQty = add(batch.remainingQuantitySmall, item.quantitySmall);
            const restoredVal = add(batch.remainingInventoryValue, item.totalInventoryValue);
            batch.remainingQuantitySmall = toDecimal128(restoredQty);
            batch.remainingInventoryValue = toDecimal128(restoredVal);
            if (typeof batch.save === 'function') {
              await batch.save({ session: tx.session });
            }
            if (typeof m.InventoryMovement?.create === 'function') {
              let maxSeq = 0;
              if (typeof m.InventoryMovement?.findOne === 'function') {
                const last = await m.InventoryMovement.findOne({ batchId: batch._id })
                  .sort({ sequenceNo: -1 })
                  .select({ sequenceNo: 1 })
                  .session(tx.session);
                if (last && typeof last.sequenceNo === 'number') {
                  maxSeq = last.sequenceNo;
                }
              }
              const seq =
                maxSeq > 0
                  ? maxSeq + 1
                  : Math.max(
                      Number(batch.version ?? 0) + 1,
                      await nextSequence(`batch-movement:${batch._id}`, { ...context, ...tx })
                    );
              const [restoredMovement] = await m.InventoryMovement.create(
                [
                  {
                    batchId: batch._id,
                    materialId: batch.materialId,
                    sequenceNo: seq,
                    kind: 'PURCHASE_RETURN_RESTORE',
                    quantitySmall: item.quantitySmall,
                    inventoryValue: item.totalInventoryValue,
                    quantityAfterSmall: batch.remainingQuantitySmall,
                    inventoryValueAfter: batch.remainingInventoryValue,
                    occurredOn,
                    recordedBy: context.actorId,
                    reason: input.reason ?? 'استعادة مخزون لإلغاء مرتجع مشتريات',
                    sourceType: 'PURCHASE_RETURN_VOID',
                    sourceId: String(header._id),
                    reversesMovementId: item.movementId
                  }
                ],
                { session: tx.session }
              );
              if (restoredMovement?._id) {
                voidMovementIds.push(restoredMovement._id);
              }
            }
          }
          const affectedMaterialIds = [...new Set(returnItems.map((it) => String(it.materialId)))];
          if (typeof m.RawMaterial?.updateMany === 'function') {
            await m.RawMaterial.updateMany(
              { _id: { $in: affectedMaterialIds } },
              { $inc: { stockVersion: 1 } },
              { session: tx.session }
            );
          }
          const notifyWarnings = context.warningsPort?.onBatchReturned ?? invalidateWarningsCache;
          notifyWarnings(affectedMaterialIds);
        }
      }

      // Reverse financial settlement on Supplier Account & Cash Drawer when voiding a settled RETURNED document
      const netRefundVal = header.netRefundValue
        ? toApiString(header.netRefundValue)
        : header.totalInventoryValue
          ? toApiString(header.totalInventoryValue)
          : '0';
      const voidSupplierId = header.supplierId ?? header.supplierSnapshot?.id ?? null;
      const shouldReverseFinancial =
        header.status === 'RETURNED' &&
        header.settlementType !== 'NONE' &&
        voidSupplierId &&
        compare(netRefundVal, '0') > 0 &&
        (!context.returnModels || context.supplierPort);

      if (shouldReverseFinancial) {
        const reversalCtx = { ...context, ...tx, operationRequestId: undefined };
        const recordDebtFn = context.supplierPort?.recordDebt ?? recordDebt;
        const payDebtFn = context.supplierPort?.payDebt ?? payDebt;
        const collectFn = context.supplierPort?.collectReceivable ?? collectReceivable;

        if (header.settlementType === 'CASH_REFUND') {
          const reverseMethod =
            header.refundMethod && header.refundMethod !== 'CREDIT_NOTE'
              ? header.refundMethod
              : 'CASH';
          await recordDebtFn(
            voidSupplierId,
            {
              amount: netRefundVal,
              occurredOn,
              paymentMethod: 'CREDIT_NOTE',
              origin: 'PURCHASE_RETURN_VOID',
              referenceNo: header.returnNo,
              notes: `عكس قيد استرداد نقدي لإلغاء مرتجع رقم ${header.returnNo}`
            },
            reversalCtx
          );
          await payDebtFn(
            voidSupplierId,
            {
              amount: netRefundVal,
              occurredOn,
              paymentMethod: reverseMethod,
              origin: 'PURCHASE_RETURN_VOID',
              referenceNo: header.returnNo,
              notes: `رد مبلغ الاسترداد النقدي لإلغاء مرتجع رقم ${header.returnNo}`
            },
            reversalCtx
          );
        } else if (header.settlementType === 'DEBT_DEDUCTION') {
          const origEntries = !context.returnModels
            ? await SupplierAccountEntry.find({
                supplierId: voidSupplierId,
                origin: 'PURCHASE_RETURN',
                referenceNo: header.returnNo
              })
                .sort({ sequenceNo: 1 })
                .session(tx.session)
            : [];

          if (origEntries.length > 0) {
            for (const orig of origEntries) {
              const origAmt = toApiString(orig.amount);
              if (orig.kind === 'DEBT_PAYMENT') {
                await recordDebtFn(
                  voidSupplierId,
                  {
                    amount: origAmt,
                    occurredOn,
                    paymentMethod: 'CREDIT_NOTE',
                    origin: 'PURCHASE_RETURN_VOID',
                    referenceNo: header.returnNo,
                    notes: `استعادة مديونية المورد لإلغاء مرتجع رقم ${header.returnNo}`
                  },
                  reversalCtx
                );
              } else if (orig.kind === 'RECEIVABLE') {
                try {
                  await collectFn(
                    voidSupplierId,
                    {
                      amount: origAmt,
                      occurredOn,
                      paymentMethod: 'CREDIT_NOTE',
                      origin: 'PURCHASE_RETURN_VOID',
                      referenceNo: header.returnNo,
                      notes: `إلغاء رصيد دائن (مستحقات) لإلغاء مرتجع رقم ${header.returnNo}`
                    },
                    reversalCtx
                  );
                } catch (err) {
                  if (err?.code === 'COLLECTION_EXCEEDS_RECEIVABLE') {
                    const account = await SupplierAccount.findOne({ supplierId: voidSupplierId })
                      .select({ receivableBalance: 1 })
                      .session(tx.session);
                    const curRec = account?.receivableBalance
                      ? toApiString(account.receivableBalance)
                      : '0';
                    let remainder = origAmt;
                    if (compare(curRec, '0') > 0) {
                      await collectFn(
                        voidSupplierId,
                        {
                          amount: curRec,
                          occurredOn,
                          paymentMethod: 'CREDIT_NOTE',
                          origin: 'PURCHASE_RETURN_VOID',
                          referenceNo: header.returnNo,
                          notes: `إلغاء الرصيد الدائن المتبقي لمرتجع رقم ${header.returnNo}`
                        },
                        reversalCtx
                      );
                      remainder = toApiString(subtract(origAmt, curRec));
                    }
                    if (compare(remainder, '0') > 0) {
                      await recordDebtFn(
                        voidSupplierId,
                        {
                          amount: remainder,
                          occurredOn,
                          paymentMethod: 'CREDIT_NOTE',
                          origin: 'PURCHASE_RETURN_VOID',
                          referenceNo: header.returnNo,
                          notes: `استعادة قيمة مرتجع ملغي رقم ${header.returnNo} كمديونية`
                        },
                        reversalCtx
                      );
                    }
                  } else {
                    throw err;
                  }
                }
              }
            }
          } else {
            await recordDebtFn(
              voidSupplierId,
              {
                amount: netRefundVal,
                occurredOn,
                paymentMethod: 'CREDIT_NOTE',
                origin: 'PURCHASE_RETURN_VOID',
                referenceNo: header.returnNo,
                notes: `استعادة مديونية المورد لإلغاء مرتجع رقم ${header.returnNo}`
              },
              reversalCtx
            );
          }
        }
      }

      header.status = 'VOIDED';
      header.voidedAt = new Date();
      header.voidedBy = context.actorId ?? null;
      header.voidReason = input.reason ?? 'إلغاء عكسي للمرتجع';
      header.voidMovementIds = voidMovementIds;
      if (typeof header.save === 'function') {
        await header.save({ session: tx.session });
      }

      // RET-S05: Emit purchase-return.voided domain event and forensic audit event
      if (context.auditModel || !context.returnModels) {
        await writeAudit(
          {
            eventType: 'PURCHASE_RETURN_VOIDED',
            category: 'FINANCIAL',
            module: 'purchase-returns',
            action: 'VOIDED',
            actor: { type: context.actorType, id: context.actorId },
            entity: { type: 'PurchaseReturn', id: header._id },
            result: 'SUCCESS',
            severity: 'WARN',
            metadataSafe: {
              returnNo: header.returnNo,
              voidReason: header.voidReason,
              totalInventoryValue: header.totalInventoryValue ? toApiString(header.totalInventoryValue) : '0',
              netRefundValue: header.netRefundValue ? toApiString(header.netRefundValue) : '0'
            },
            requestId: context.requestId
          },
          { ...context, ...tx }
        );
      }

      if (context.outboxModel || !context.returnModels) {
        await enqueueDomainEvent(
          {
            aggregateType: 'PurchaseReturn',
            aggregateId: String(header._id),
            eventType: 'purchase-return.voided',
            payload: {
              returnId: String(header._id),
              returnNo: header.returnNo,
              status: 'VOIDED',
              supplierId: header.supplierId ? String(header.supplierId) : null,
              voidReason: header.voidReason,
              voidedAt: header.voidedAt,
              totalInventoryValue: header.totalInventoryValue ? toApiString(header.totalInventoryValue) : '0',
              netRefundValue: header.netRefundValue ? toApiString(header.netRefundValue) : '0'
            },
            sequence: 2
          },
          { ...context, ...tx }
        );
      }

      return { return: header };
    },
    context,
    context.transactionOptions
  );
}

/**
 * RET-S07: Public contract preventing double-return or illegal mutation of a purchase receipt
 * that already has active (non-voided) purchase returns linked to its items.
 */
export async function validateReceiptHasNoActiveReturns(purchaseItemIds = [], context = {}) {
  const ids = (Array.isArray(purchaseItemIds) ? purchaseItemIds : [purchaseItemIds])
    .filter(Boolean)
    .map(String);
  if (ids.length === 0) {
    return { valid: true, activeReturnCount: 0 };
  }
  const m = context.returnModels ?? defaults;
  const linkedItems =
    (await m.PurchaseReturnItem.find({ purchaseItemId: { $in: ids } }).session?.(context.session)) ??
    (await m.PurchaseReturnItem.find({ purchaseItemId: { $in: ids } }));

  if (!linkedItems || linkedItems.length === 0) {
    return { valid: true, activeReturnCount: 0 };
  }

  const returnIds = [...new Set(linkedItems.map((item) => String(item.returnId)))];
  const activeReturns =
    (await m.PurchaseReturn.find({
      _id: { $in: returnIds },
      status: { $ne: 'VOIDED' }
    }).session?.(context.session)) ??
    (await m.PurchaseReturn.find({
      _id: { $in: returnIds },
      status: { $ne: 'VOIDED' }
    }));

  if (activeReturns && activeReturns.length > 0) {
    throw new ApiError({
      code: 'PURCHASE_RECEIPT_HAS_ACTIVE_RETURNS',
      status: 409,
      messageAr: 'لا يمكن تعديل أو إلغاء فاتورة مشتريات مرتبطة بمرتجعات نشطة'
    });
  }

  return { valid: true, activeReturnCount: 0 };
}

export { returnDto, returnItemDto, returnMovementDto };
