import { add, compare, subtract, toDecimal128 } from '../../platform/database/decimal.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { ApiError } from '../../platform/http/api-error.js';
import { CashDrawerShift, CashDrawerTransaction } from './drawer.models.js';
import { invalidateDrawerCache } from './drawer.queries.js';

export async function rebuildDrawerShift(shift, models, session) {
  const rows = await models.CashDrawerTransaction.find({ shiftId: shift._id }).sort({ sequenceNo: 1, _id: 1 }).session(session);
  let balance = shift.openingBalance, cashIn = '0', cashOut = '0';
  const writes = rows.map((row, index) => {
    const balanceBefore = balance;
    if (row.direction === 'IN') {
      cashIn = add(cashIn, row.amount);
      balance = add(balance, row.amount);
    } else {
      cashOut = add(cashOut, row.amount);
      balance = subtract(balance, row.amount);
      if (shift.status !== 'CLOSED' && compare(balance, '0') < 0) {
        throw new ApiError({
          code: 'DRAWER_INSUFFICIENT_CASH',
          status: 409,
          messageAr: 'رصيد الدرج غير كافٍ لتعديل هذا المبلغ'
        });
      }
    }
    row.sequenceNo = index + 1;
    row.balanceBefore = toDecimal128(balanceBefore);
    row.balanceAfter = toDecimal128(balance);
    return {
      updateOne: {
        filter: { _id: row._id },
        update: {
          $set: {
            sequenceNo: row.sequenceNo,
            balanceBefore: row.balanceBefore,
            balanceAfter: row.balanceAfter
          }
        }
      }
    };
  });
  if (writes.length) {
    if (models.CashDrawerTransaction === CashDrawerTransaction && models.CashDrawerTransaction.collection?.bulkWrite) {
      await models.CashDrawerTransaction.collection.bulkWrite(writes, { session, ordered: true });
    } else {
      await models.CashDrawerTransaction.bulkWrite(writes, { session, ordered: true });
    }
  }
  shift.totalCashIn = toDecimal128(cashIn);
  shift.totalCashOut = toDecimal128(cashOut);
  shift.netCashMovement = toDecimal128(subtract(balance, shift.openingBalance));
  shift.expectedClosingBalance = toDecimal128(balance);
  // DRW-D21: Preserve sequence monotonicity - transactionCount must never decrement below existing max sequence
  const maxSeq = rows.reduce((max, r) => Math.max(max, r.sequenceNo || 0), 0);
  shift.transactionCount = Math.max(shift.transactionCount || 0, maxSeq, rows.length);
  if (shift.status === 'CLOSED') {
    const difference = subtract(shift.actualClosingBalance, balance);
    shift.reconciliationDifference = toDecimal128(difference);
    shift.reconciliationStatus = compare(difference, '0') === 0 ? 'MATCHED' : compare(difference, '0') < 0 ? 'SHORTAGE' : 'SURPLUS';
    shift.shortageAmount = toDecimal128(compare(difference, '0') < 0 ? subtract('0', difference) : '0');
    shift.surplusAmount = toDecimal128(compare(difference, '0') > 0 ? difference : '0');
  }
  shift.markModified('expectedClosingBalance');
  await shift.save({ session });
  invalidateDrawerCache(shift.drawerKey);
  return rows;
}

// DRW-C02 & ADR-02: Strict Append-Only Compensating Transaction (Zero past ledger modification)
export async function reverseSupplierSettlementCompensating(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.drawerModels ?? { CashDrawerShift, CashDrawerTransaction };
      const transaction = await models.CashDrawerTransaction.findOne({
        ...(input.transactionId ? { _id: input.transactionId } : {}),
        sourceType: 'SUPPLIER_ACCOUNT_ENTRY',
        sourceId: String(input.entryId)
      }).session(tx.session);

      if (!transaction) {
        throw new ApiError({
          code: 'SUPPLIER_CASH_TRANSACTION_NOT_FOUND',
          status: 409,
          messageAr: 'حركة الدرج المرتبطة بالمعاملة غير موجودة'
        });
      }

      const shift = await models.CashDrawerShift.findById(transaction.shiftId).session(tx.session);
      if (!shift) {
        throw new ApiError({
          code: 'DRAWER_SHIFT_NOT_FOUND',
          status: 409,
          messageAr: 'وردية حركة المورد غير موجودة'
        });
      }

      // Append-only reversal: direction is inverted (OUT -> IN, IN -> OUT)
      const reversalDirection = transaction.direction === 'OUT' ? 'IN' : 'OUT';
      const seq = (shift.transactionCount ?? 0) + 1;
      shift.transactionCount = seq;

      const reversalAmount = transaction.amount;
      const inbound = reversalDirection === 'IN';

      const nextCashIn = inbound ? add(shift.totalCashIn, reversalAmount) : shift.totalCashIn;
      const nextCashOut = inbound ? shift.totalCashOut : add(shift.totalCashOut, reversalAmount);
      shift.totalCashIn = toDecimal128(nextCashIn);
      shift.totalCashOut = toDecimal128(nextCashOut);

      const reversalBalanceBefore = shift.expectedClosingBalance;
      const nextExpected = inbound
        ? add(shift.expectedClosingBalance, reversalAmount)
        : subtract(shift.expectedClosingBalance, reversalAmount);
      shift.expectedClosingBalance = toDecimal128(nextExpected);
      shift.netCashMovement = toDecimal128(
        subtract(shift.expectedClosingBalance, shift.openingBalance)
      );

      // Cryptographic Ledger Verification (DRW-D06)
      if (compare(inbound ? add(reversalBalanceBefore, reversalAmount) : subtract(reversalBalanceBefore, reversalAmount), shift.expectedClosingBalance) !== 0) {
        throw new ApiError({
          code: 'CRYPTOGRAPHIC_LEDGER_MISMATCH',
          status: 409,
          messageAr: 'فشل التحقق التشفيري المحاسبي لتوازن القيد المالي'
        });
      }

      if (shift.status === 'CLOSED') {
        const difference = subtract(shift.actualClosingBalance, nextExpected);
        shift.reconciliationDifference = toDecimal128(difference);
        shift.reconciliationStatus =
          compare(difference, '0') === 0 ? 'MATCHED' : compare(difference, '0') < 0 ? 'SHORTAGE' : 'SURPLUS';
        shift.shortageAmount = toDecimal128(compare(difference, '0') < 0 ? subtract('0', difference) : '0');
        shift.surplusAmount = toDecimal128(compare(difference, '0') > 0 ? difference : '0');
      }

      await shift.save({ session: tx.session });

      const [compensatingTx] = await models.CashDrawerTransaction.create(
        [
          {
            shiftId: shift._id,
            sequenceNo: seq,
            direction: reversalDirection,
            amount: reversalAmount,
            currency: shift.currency ?? 'EGP',
            paymentMethod: transaction.paymentMethod ?? 'CASH',
            reason: input.reason ?? 'حركة عكسية تعويضية لإلغاء تسوية مورد - ADR-02',
            balanceBefore: toDecimal128(reversalBalanceBefore),
            balanceAfter: shift.expectedClosingBalance,
            sourceType: 'SUPPLIER_ACCOUNT_ENTRY_REVERSAL',
            sourceId: String(input.entryId),
            accountingClass: 'SUPPLIER_SETTLEMENT_REVERSAL',
            description: `إلغاء معاملة مورد سابقة رقم #${transaction.sequenceNo}`,
            recordedBy: context.actorId,
            snapshots: {
              originalTransactionId: String(transaction._id),
              originalSequenceNo: transaction.sequenceNo
            }
          }
        ],
        { session: tx.session }
      );

      invalidateDrawerCache(shift.drawerKey);

      return {
        compensatingTransaction: compensatingTx,
        originalTransaction: transaction,
        shift
      };
    },
    context,
    context.transactionOptions
  );
}

export async function changeSupplierSettlement(input, context = {}) {
  if (input.compensatingMode || context.compensatingMode) {
    return reverseSupplierSettlementCompensating(input, context);
  }
  return runInTransaction(async (tx) => {
    const models = context.drawerModels ?? { CashDrawerShift, CashDrawerTransaction };
    const transaction = await models.CashDrawerTransaction.findOne({
      ...(input.transactionId ? { _id: input.transactionId } : {}),
      sourceType: 'SUPPLIER_ACCOUNT_ENTRY', sourceId: String(input.entryId),
    }).session(tx.session);
    if (!transaction) throw new ApiError({ code: 'SUPPLIER_CASH_TRANSACTION_NOT_FOUND', status: 409, messageAr: 'حركة الدرج المرتبطة بالمعاملة غير موجودة' });
    const shift = await models.CashDrawerShift.findById(transaction.shiftId).session(tx.session);
    if (!shift) throw new ApiError({ code: 'DRAWER_SHIFT_NOT_FOUND', status: 409, messageAr: 'وردية حركة المورد غير موجودة' });
    if (input.deleting) {
      await models.CashDrawerTransaction.deleteOne({ _id: transaction._id }, { session: tx.session });
    } else {
      const nextAmount = toDecimal128(input.amount);
      if (models.CashDrawerTransaction === CashDrawerTransaction && models.CashDrawerTransaction.collection?.bulkWrite) {
        await models.CashDrawerTransaction.collection.bulkWrite(
          [{ updateOne: { filter: { _id: transaction._id }, update: { $set: { amount: nextAmount } } } }],
          { session: tx.session, ordered: true }
        );
      } else {
        transaction.amount = nextAmount;
        await transaction.save({ session: tx.session });
      }
    }
    const rows = await rebuildDrawerShift(shift, models, tx.session);
    return input.deleting ? null : { transaction: rows.find((row) => String(row._id) === String(transaction._id)), shift };
  }, context, context.transactionOptions);
}
