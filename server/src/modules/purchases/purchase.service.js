import { DateTime } from 'luxon';
import { add, multiply, roundMoney, toApiString, toDecimal128 } from '../../platform/database/decimal.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { ApiError } from '../../platform/http/api-error.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { MeasurementUnit, RawMaterial } from '../inventory/inventory.models.js';
import { Supplier } from '../suppliers/supplier.models.js';
import { PurchaseGroup, PurchaseItem, SupplierPurchaseInvoice } from './purchase.models.js';
const defaults = {
  MeasurementUnit,
  PurchaseGroup,
  PurchaseItem,
  RawMaterial,
  SupplierPurchaseInvoice,
  Supplier
};
const number = (prefix, n) => `${prefix}-${String(n).padStart(6, '0')}`;
async function prepareItems(inputs, models, context) {
  const uniqueMaterialIds = [...new Set(inputs.map((i) => String(i.materialId)))];
  const materials = await models.RawMaterial.find({ _id: { $in: uniqueMaterialIds } }).session(context.session);
  if (materials.length !== uniqueMaterialIds.length)
    throw new ApiError({
      code: 'INVALID_PURCHASE_MATERIAL',
      status: 422,
      messageAr: 'إحدى المواد غير موجودة'
    });
  const materialMap = new Map(materials.map((m) => [String(m._id), m]));

  const largeUnitIds = [...new Set(materials.map((m) => String(m.largeUnitId)))];
  const units = await models.MeasurementUnit.find({
    _id: { $in: largeUnitIds }
  }).session(context.session);
  const unitMap = new Map(units.map((u) => [String(u._id), u]));

  // PUR-F01: Support multiple suppliers per material; use item.supplierId if specified, or material.supplierId, or context.directSupplierId
  const neededSupplierIds = new Set();
  for (const input of inputs) {
    const mat = materialMap.get(String(input.materialId));
    const suppId = input.supplierId || context.directSupplierId || mat?.supplierId;
    if (suppId) neededSupplierIds.add(String(suppId));
  }

  const suppliers = await models.Supplier.find({
    _id: { $in: [...neededSupplierIds] }
  }).session(context.session);
  const supplierMap = new Map(suppliers.map((item) => [String(item._id), item]));

  return inputs.map((input) => {
    const material = materialMap.get(String(input.materialId));
    if (material.deletedAt || material.isArchived === true || material.status === 'ARCHIVED') {
      throw new ApiError({
        code: 'MATERIAL_ARCHIVED',
        status: 409,
        messageAr: `لا يمكن الشراء للمادة المؤرشفة (${material.name}) — قم بتفعيلها أولاً`
      });
    }
    const unit = unitMap.get(String(material.largeUnitId));
    const resolvedSupplierId = input.supplierId || context.directSupplierId || material.supplierId;
    const supplier = supplierMap.get(String(resolvedSupplierId));
    if (!unit)
      throw new ApiError({
        code: 'PURCHASE_UNIT_MISSING',
        status: 409,
        messageAr: 'وحدة شراء المادة غير موجودة'
      });
    if (!supplier)
      throw new ApiError({
        code: 'PURCHASE_SUPPLIER_NOT_FOUND',
        status: 422,
        messageAr: 'مورد إحدى المواد غير موجود'
      });
    if (supplier.status === 'ARCHIVED' || supplier.isArchived === true) {
      throw new ApiError({
        code: 'SUPPLIER_ARCHIVED',
        status: 409,
        messageAr: `لا يمكن الشراء من مورد مؤرشف (${supplier.name}) — قم بتفعيله أولاً`
      });
    }
    const quantitySmall = multiply(input.quantityLarge, material.conversionFactor);
    // Rounded like the batch inventory value so purchase subtotals and stock
    // value never drift apart over many transactions.
    const lineTotal = roundMoney(multiply(input.quantityLarge, input.largeUnitPrice));
    return {
      materialId: material._id,
      supplierId: supplier._id,
      materialSnapshot: {
        id: String(material._id),
        name: material.name,
        conversionFactor: toApiString(material.conversionFactor)
      },
      supplierSnapshot: {
        id: String(supplier._id),
        name: supplier.name,
        phone: supplier.phone ?? ''
      },
      unitSnapshot: { id: String(unit._id), name: unit.nameAr },
      lastBatchPriceSnapshot: material.referenceLargeUnitPrice,
      quantityLarge: toDecimal128(input.quantityLarge),
      quantitySmall: toDecimal128(quantitySmall),
      largeUnitPrice: toDecimal128(input.largeUnitPrice),
      lineTotal: toDecimal128(lineTotal)
    };
  });
}
export async function createPurchaseGroup(input, context = {}) {
  try {
    return await runInTransaction(
      async (tx) => {
        const m = context.purchaseModels ?? defaults;
        const rows = await prepareItems(input.items, m, { ...context, ...tx, directSupplierId: input.directSupplierId });
        const seq = await nextSequence('purchase-group', { ...context, ...tx });
        const subtotal = rows.reduce((sum, row) => add(sum, row.lineTotal), '0');
        const [group] = await m.PurchaseGroup.create(
          [
            {
              groupNo: number('PUR', seq),
              supplierInvoiceRef: input.supplierInvoiceRef ?? null,
              directSupplierId: input.directSupplierId ?? null,
              invoiceDate: input.invoiceDate ?? DateTime.now().setZone('Africa/Cairo').toISODate(),
              subtotal: toDecimal128(subtotal),
              itemCount: rows.length,
              createdBy: context.actorId,
              operationRequestId: context.operationRequestId
            }
          ],
          { session: tx.session }
        );
        const items = await m.PurchaseItem.create(
          rows.map((row) => ({ ...row, groupId: group._id })),
          { session: tx.session, ordered: true }
        );

        // PUR-S02 & PUR-S09: Outbox Event and Forensic Audit logging
        if (!context.purchaseModels || context.outboxModel || typeof context.enqueueDomainEvent === 'function') {
          const emitEvent = context.enqueueDomainEvent ?? enqueueDomainEvent;
          const outboxSeq = await nextSequence(`outbox:PurchaseGroup:${group._id}`, { ...context, ...tx });
          await emitEvent(
            {
              aggregateType: 'PurchaseGroup',
              aggregateId: String(group._id),
              eventType: 'purchase.group_created',
              payload: {
                groupNo: group.groupNo,
                subtotal: String(subtotal),
                itemCount: rows.length,
                supplierInvoiceRef: group.supplierInvoiceRef
              },
              sequence: outboxSeq
            },
            { ...context, ...tx }
          );
        }

        if (!context.purchaseModels || context.auditModel || typeof context.recordAuditEvent === 'function') {
          if (typeof context.recordAuditEvent === 'function') {
            await context.recordAuditEvent(
              {
                module: 'PURCHASES',
                eventType: 'PURCHASE_GROUP_CREATED',
                action: 'إنشاء مجموعة مشتريات',
                entity: { type: 'PurchaseGroup', id: String(group._id) },
                metadataSafe: { groupNo: group.groupNo, itemCount: rows.length, subtotal: String(subtotal) }
              },
              { session: tx.session, actor: context.actor }
            );
          } else {
            await writeAudit(
              {
                eventType: 'PURCHASE_GROUP_CREATED',
                category: 'FINANCIAL',
                module: 'purchases',
                action: 'CREATED',
                actor: { type: context.actorType ?? 'EMPLOYEE', id: context.actorId },
                entity: { type: 'PurchaseGroup', id: group._id },
                result: 'SUCCESS',
                severity: 'INFO',
                metadataSafe: { groupNo: group.groupNo, itemCount: rows.length, subtotal: String(subtotal) },
                requestId: context.requestId
              },
              { ...context, ...tx }
            );
          }
        }

        return { group, items };
      },
      context,
      context.transactionOptions
    );
  } catch (error) {
    // PUR-C13: Graceful idempotency replay on operationRequestId collision
    if (error?.code === 11000 && context.operationRequestId) {
      const m = context.purchaseModels ?? defaults;
      const replayedGroup = await m.PurchaseGroup.findOne({
        operationRequestId: context.operationRequestId
      }).lean();
      if (replayedGroup) {
        const replayedItems = await m.PurchaseItem.find({ groupId: replayedGroup._id }).lean();
        return { group: replayedGroup, items: replayedItems, replayed: true };
      }
    }
    throw error;
  }
}
export async function updatePurchaseGroup(id, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const m = context.purchaseModels ?? defaults;
      const group = await m.PurchaseGroup.findOne({
        _id: id,
        version: input.expectedVersion,
        deletedAt: null,
        status: { $in: ['DRAFT', 'SPLIT'] }
      }).session(tx.session);
      if (!group)
        throw new ApiError({
          code: 'PURCHASE_GROUP_NOT_EDITABLE',
          status: 409,
          messageAr: 'الفاتورة غير موجودة أو بدأ تسجيلها أو تم تعديلها'
        });
      const registered = await m.PurchaseItem.exists({ groupId: id, status: 'REGISTERED' }).session(
        tx.session
      );
      if (registered)
        throw new ApiError({
          code: 'PURCHASE_ALREADY_REGISTERED',
          status: 409,
          messageAr: 'لا يمكن تعديل الفاتورة بعد أول تسجيل'
        });
      const rows = await prepareItems(input.items, m, { ...context, ...tx, directSupplierId: input.directSupplierId ?? group.directSupplierId });
      await m.PurchaseItem.deleteMany({ groupId: id }, { session: tx.session });
      await m.SupplierPurchaseInvoice.deleteMany({ groupId: id }, { session: tx.session });
      const items = await m.PurchaseItem.create(
        rows.map((row) => ({ ...row, groupId: id })),
        { session: tx.session, ordered: true }
      );
      group.supplierInvoiceRef = input.supplierInvoiceRef !== undefined ? input.supplierInvoiceRef : group.supplierInvoiceRef;
      group.directSupplierId = input.directSupplierId !== undefined ? input.directSupplierId : group.directSupplierId;
      group.invoiceDate = input.invoiceDate ?? group.invoiceDate;
      group.itemCount = rows.length;
      group.registeredCount = 0;
      group.subtotal = toDecimal128(rows.reduce((sum, row) => add(sum, row.lineTotal), '0'));
      group.status = 'DRAFT';
      group.splitOutdated = true;
      group.updatedBy = context.actorId;
      await group.save({ session: tx.session });
      if (!context.purchaseModels || context.outboxModel) {
        const outboxSeq = await nextSequence(`outbox:PurchaseGroup:${group._id}`, { ...context, ...tx });
        await enqueueDomainEvent(
          {
            aggregateType: 'PurchaseGroup',
            aggregateId: String(group._id),
            eventType: 'purchase.group_updated',
            payload: { groupNo: group.groupNo, itemCount: rows.length, subtotal: toApiString(group.subtotal) },
            sequence: outboxSeq
          },
          { ...context, ...tx }
        );
      }
      if (!context.purchaseModels || context.auditModel) {
        await writeAudit(
          {
            eventType: 'PURCHASE_GROUP_UPDATED',
            category: 'FINANCIAL',
            module: 'purchases',
            action: 'UPDATED',
            actor: { type: context.actorType ?? 'EMPLOYEE', id: context.actorId },
            entity: { type: 'PurchaseGroup', id: group._id },
            result: 'SUCCESS',
            severity: 'INFO',
            metadataSafe: { groupNo: group.groupNo, itemCount: rows.length, subtotal: toApiString(group.subtotal) },
            requestId: context.requestId
          },
          { ...context, ...tx }
        );
      }
      return { group, items, splitOutdated: true };
    },
    context,
    context.transactionOptions
  );
}
export async function deleteDraftPurchaseGroup(id, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const m = context.purchaseModels ?? defaults;
      const group = await m.PurchaseGroup.findOne({
        _id: id,
        version: input.expectedVersion,
        status: 'DRAFT',
        deletedAt: null
      }).session(tx.session);
      if (!group)
        throw new ApiError({
          code: 'PURCHASE_GROUP_NOT_DELETABLE',
          status: 409,
          messageAr: 'يمكن حذف الفاتورة المسودة فقط'
        });
      
      const now = new Date();
      group.deletedAt = now;
      group.deletedBy = context.actorId;
      await group.save({ session: tx.session });

      // PUR-D07: Cascading soft delete to prevent orphan items and invoices
      await m.PurchaseItem.updateMany(
        { groupId: id, status: 'PENDING' },
        { $set: { deletedAt: now, deletedBy: context.actorId } },
        { session: tx.session }
      );
      await m.SupplierPurchaseInvoice.deleteMany(
        { groupId: id },
        { session: tx.session }
      );

      if (!context.purchaseModels || context.outboxModel) {
        const outboxSeq = await nextSequence(`outbox:PurchaseGroup:${group._id}`, { ...context, ...tx });
        await enqueueDomainEvent(
          {
            aggregateType: 'PurchaseGroup',
            aggregateId: String(group._id),
            eventType: 'purchase.group_deleted',
            payload: { groupNo: group.groupNo },
            sequence: outboxSeq
          },
          { ...context, ...tx }
        );
      }
      if (!context.purchaseModels || context.auditModel) {
        await writeAudit(
          {
            eventType: 'PURCHASE_GROUP_DELETED',
            category: 'FINANCIAL',
            module: 'purchases',
            action: 'DELETED',
            actor: { type: context.actorType ?? 'EMPLOYEE', id: context.actorId },
            entity: { type: 'PurchaseGroup', id: group._id },
            result: 'SUCCESS',
            severity: 'WARN',
            metadataSafe: { groupNo: group.groupNo },
            requestId: context.requestId
          },
          { ...context, ...tx }
        );
      }

      return { deleted: true, groupNo: group.groupNo };
    },
    context,
    context.transactionOptions
  );
}
export const groupDto = (g) => ({
  id: String(g._id),
  groupNo: g.groupNo,
  supplierInvoiceRef: g.supplierInvoiceRef ?? null,
  directSupplierId: g.directSupplierId ? String(g.directSupplierId) : null,
  invoiceDate: g.invoiceDate,
  status: g.status,
  currency: g.currency,
  itemCount: g.itemCount,
  registeredCount: g.registeredCount,
  subtotal: toApiString(g.subtotal),
  splitVersion: g.splitVersion,
  splitOutdated: g.splitOutdated,
  version: g.version ?? 0
});
export const itemDto = (i) => ({
  id: String(i._id),
  groupId: String(i.groupId),
  supplierInvoiceId: i.supplierInvoiceId ? String(i.supplierInvoiceId) : null,
  material: i.materialSnapshot,
  supplier: i.supplierSnapshot,
  unit: i.unitSnapshot,
  lastBatchPrice: i.lastBatchPriceSnapshot ? toApiString(i.lastBatchPriceSnapshot) : null,
  quantityLarge: toApiString(i.quantityLarge),
  quantitySmall: toApiString(i.quantitySmall),
  largeUnitPrice: toApiString(i.largeUnitPrice),
  lineTotal: toApiString(i.lineTotal),
  status: i.status,
  batchId: i.batchId ? String(i.batchId) : null,
  movementId: i.movementId ? String(i.movementId) : null,
  receivedOn: i.receivedOn ?? null,
  expiryOn: i.expiryOn ?? null,
  version: i.version ?? 0
});
