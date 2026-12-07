import { writeAudit } from '../../platform/audit/audit-writer.js';
import { add, subtract, toApiString, toDecimal128 } from '../../platform/database/decimal.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { ApiError } from '../../platform/http/api-error.js';
import { Supplier, SupplierAccount, SupplierAccountEntry } from './supplier.models.js';
import { applyEntryChange, displayBalances, entryEffect } from './supplier-balances.js';
import { changeSupplierCashEffect } from './drawer-supplier.port.js';

/**
 * Recalculate running balance snapshots accurately from true raw ledger balances
 * while writing only rows whose displayed snapshot actually changed (O(ΔN) writes).
 * Avoids snapshot drift when earlier edits/deletions cross zero between debt and receivable.
 */
async function refreshSnapshotsDelta(models, account, _startSequenceNo, context) {
  const rows = await models.SupplierAccountEntry.find({ supplierId: account.supplierId })
    .sort({ sequenceNo: 1, _id: 1 })
    .session(context.session);

  let debt = account.debtLedgerBalance ?? account.debtBalance ?? '0';
  let receivable = account.receivableLedgerBalance ?? account.receivableBalance ?? '0';
  for (const row of rows) {
    const effect = entryEffect(row.kind, row.amount);
    debt = subtract(debt, effect.debt);
    receivable = subtract(receivable, effect.receivable);
  }

  const changes = [];
  for (const row of rows) {
    const effect = entryEffect(row.kind, row.amount);
    debt = add(debt, effect.debt);
    receivable = add(receivable, effect.receivable);
    const visible = displayBalances(debt, receivable);
    const prevDebtStr = row.debtBalanceAfter !== undefined ? toApiString(row.debtBalanceAfter) : null;
    const prevRecStr = row.receivableBalanceAfter !== undefined ? toApiString(row.receivableBalanceAfter) : null;
    const nextDebtStr = toApiString(visible.debt);
    const nextRecStr = toApiString(visible.receivable);
    const balances = {
      debtBalanceAfter: toDecimal128(visible.debt),
      receivableBalanceAfter: toDecimal128(visible.receivable)
    };
    Object.assign(row, balances);
    if (prevDebtStr !== nextDebtStr || prevRecStr !== nextRecStr) {
      changes.push({ updateOne: { filter: { _id: row._id }, update: { $set: balances } } });
    }
  }

  if (changes.length) {
    await models.SupplierAccountEntry.bulkWrite(changes, { session: context.session, ordered: true });
  }

  return rows;
}

async function changeEntry(entryId, input, deleting, context = {}) {
  return runInTransaction(
    async (tx) => {
      const ctx = { ...context, ...tx };
      const models = context.models ?? { Supplier, SupplierAccount, SupplierAccountEntry };
      const entry = await models.SupplierAccountEntry.findById(entryId).session(tx.session);
      if (!entry) {
        throw new ApiError({
          code: 'SUPPLIER_ENTRY_NOT_FOUND',
          status: 404,
          messageAr: 'المعاملة غير موجودة أو تم حذفها'
        });
      }

      if (entry.origin && entry.origin !== 'MANUAL') {
        throw new ApiError({
          code: 'SYSTEM_ENTRY_LOCKED',
          status: 409,
          messageAr: 'لا يمكن تعديل أو حذف قيد ناتج عن فاتورة مشتريات أو مرتجع — قم بالتعديل من شاشة المشتريات أو المرتجعات'
        });
      }

      if (models.Supplier && typeof models.Supplier.findById === 'function') {
        const supplier = await models.Supplier.findById(entry.supplierId).session(tx.session);
        if (supplier && (supplier.status === 'ARCHIVED' || supplier.isArchived === true)) {
          throw new ApiError({
            code: 'SUPPLIER_ARCHIVED',
            status: 409,
            messageAr: 'لا يمكن تعديل أو حذف حركات مالية لمورد مؤرشف — قم بتفعيله أولاً'
          });
        }
      }

      const accountQuery = { supplierId: entry.supplierId };
      if (input.expectedAccountVersion !== undefined) {
        accountQuery.version = input.expectedAccountVersion;
      }
      const account = await models.SupplierAccount.findOne(accountQuery).session(tx.session);
      if (!account) {
        throw new ApiError({
          code: 'SUPPLIER_ACCOUNT_VERSION_CONFLICT',
          status: 409,
          messageAr: 'حساب المورد تغير، أعد تحميل الصفحة'
        });
      }

      const before = {
        kind: entry.kind,
        amount: toApiString(entry.amount),
        occurredOn: entry.occurredOn,
        notes: entry.notes ?? ''
      };
      const delta = subtract(deleting ? '0' : input.amount, entry.amount);
      applyEntryChange(account, entry.kind, delta);
      account.markModified('debtBalance');
      await account.save({ session: tx.session });

      let drawerTransaction = null;
      const isCash = (entry.paymentMethod || 'CASH') === 'CASH';
      if (['DEBT_PAYMENT', 'RECEIVABLE_COLLECTION'].includes(entry.kind) && isCash) {
        drawerTransaction = await changeSupplierCashEffect(
          {
            entryId: entry._id,
            supplierId: entry.supplierId,
            transactionId: entry.drawerTransactionId,
            amount: input.amount,
            deleting,
            reason: input.reason ?? (deleting ? 'حذف قيد' : 'تعديل قيد')
          },
          ctx
        );
      }

      const seqNo = entry.sequenceNo;
      if (deleting) {
        await models.SupplierAccountEntry.deleteOne({ _id: entry._id }, { session: tx.session });
      } else {
        entry.amount = toDecimal128(input.amount);
        entry.occurredOn = input.occurredOn;
        entry.notes = input.notes ?? '';
        entry.updatedAt = new Date();
        entry.updatedBy = context.actorId;
        await entry.save({ session: tx.session });
      }

      const rows = await refreshSnapshotsDelta(models, account, seqNo, ctx);
      const saved = deleting ? null : (rows.find((row) => String(row._id) === String(entryId)) ?? entry);

      const reason = input.reason ?? (deleting ? 'حذف قيد بناءً على طلب المستخدم' : 'تعديل قيد بناءً على طلب المستخدم');
      await writeAudit(
        {
          eventType: deleting ? 'SUPPLIER_ACCOUNT_ENTRY_DELETED' : 'SUPPLIER_ACCOUNT_ENTRY_UPDATED',
          category: 'FINANCIAL',
          module: 'suppliers',
          action: deleting ? 'DELETED' : 'UPDATED',
          actor: { type: context.actorType, id: context.actorId },
          entity: { type: 'SupplierAccountEntry', id: entry._id },
          metadataSafe: {
            before,
            ...(deleting ? {} : { after: { amount: input.amount, occurredOn: input.occurredOn, notes: input.notes ?? '' } }),
            reason
          },
          result: 'SUCCESS',
          severity: 'INFO',
          requestId: context.requestId
        },
        ctx
      );

      await enqueueDomainEvent(
        {
          aggregateType: 'SupplierAccount',
          aggregateId: String(account._id),
          eventType: 'supplier.account-updated',
          payload: {
            supplierId: String(entry.supplierId),
            debtBalance: toApiString(account.debtBalance),
            receivableBalance: toApiString(account.receivableBalance)
          },
          sequence: account.version
        },
        ctx
      );

      return {
        ...(deleting ? { deleted: true, entryId: String(entry._id) } : { entry: saved }),
        account,
        drawerTransaction
      };
    },
    context,
    context.transactionOptions
  );
}

export const deleteSupplierEntry = (entryId, input, context) => changeEntry(entryId, input, true, context);
export const updateSupplierEntry = (entryId, input, context) => changeEntry(entryId, input, false, context);
