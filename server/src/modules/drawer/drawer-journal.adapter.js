import { add, compare, subtract, toApiString, toDecimal128 } from '../../platform/database/decimal.js';
import { ApiError } from '../../platform/http/api-error.js';
import { CashDrawerShift, CashDrawerTransaction } from './drawer.models.js';

const defaults = { CashDrawerShift, CashDrawerTransaction };

export const GL_ACCOUNTS = {
  CASH_DRAWER: { code: '10101', nameAr: 'النقدية بالصندوق والخزينة', type: 'ASSET' },
  BANK_DIGITAL_CLEARING: { code: '10201', nameAr: 'وسائط الدفع والتحصيل الإلكتروني', type: 'ASSET' },
  SUPPLIERS_PAYABLE: { code: '20101', nameAr: 'جاري الموردين وأوراق الدفع', type: 'LIABILITY' },
  CASH_FLOAT_CLEARING: { code: '30101', nameAr: 'حساب وسيط تسويات وعهدة النقدية', type: 'EQUITY' },
  SALES_REVENUE: { code: '40101', nameAr: 'إيرادات مبيعات الكافيه', type: 'REVENUE' },
  CASH_SURPLUS_REVENUE: { code: '40201', nameAr: 'إيرادات فائض الصندوق', type: 'REVENUE' },
  OPERATING_EXPENSES: { code: '50101', nameAr: 'مصروفات تشغيلية ونثرية', type: 'EXPENSE' },
  CASH_SHORTAGE_EXPENSE: { code: '50201', nameAr: 'مصروفات عجز الصندوق', type: 'EXPENSE' }
};

/**
 * Verifies that a journal entry is mathematically balanced: sum(Debit) === sum(Credit)
 */
export function verifyJournalBalance(journalEntry) {
  if (!journalEntry || !Array.isArray(journalEntry.lines)) {
    return { isBalanced: false, totalDebit: '0.00', totalCredit: '0.00', difference: '0.00' };
  }

  let totalDebit = '0';
  let totalCredit = '0';

  for (const line of journalEntry.lines) {
    if (line.debit) totalDebit = add(totalDebit, line.debit);
    if (line.credit) totalCredit = add(totalCredit, line.credit);
  }

  const diff = subtract(totalDebit, totalCredit);
  const isBalanced = compare(diff, '0') === 0;

  return {
    isBalanced,
    totalDebit: toApiString(toDecimal128(totalDebit)),
    totalCredit: toApiString(toDecimal128(totalCredit)),
    difference: toApiString(toDecimal128(diff))
  };
}

/**
 * Generates double-entry balanced General Ledger journal entry from a closed shift and its transactions.
 */
export function generateShiftJournalEntry(shift, transactions = [], options = {}) {
  const aggregateByAccount = options.aggregateByAccount ?? true;
  const rawLines = [];

  const addDebit = (account, amount, description, metadata = {}) => {
    if (!amount || compare(amount, '0') === 0) return;
    rawLines.push({
      accountCode: account.code,
      accountName: account.nameAr,
      accountType: account.type,
      debit: toApiString(toDecimal128(amount)),
      credit: '0.00',
      description,
      ...metadata
    });
  };

  const addCredit = (account, amount, description, metadata = {}) => {
    if (!amount || compare(amount, '0') === 0) return;
    rawLines.push({
      accountCode: account.code,
      accountName: account.nameAr,
      accountType: account.type,
      debit: '0.00',
      credit: toApiString(toDecimal128(amount)),
      description,
      ...metadata
    });
  };

  for (const tx of transactions) {
    const amt = toApiString(tx.amount);
    const method = tx.paymentMethod ?? 'CASH';
    const isDigital = method === 'CARD' || method === 'INSTAPAY' || method === 'WALLET';

    // 1. Sales & Order Payments
    if (tx.direction === 'IN' && (tx.accountingClass === 'ORDER_PAYMENT' || tx.sourceType === 'ORDER')) {
      if (isDigital) {
        addDebit(GL_ACCOUNTS.BANK_DIGITAL_CLEARING, amt, `تحصيل مبيعات إلكترونية (${method}) - حركة #${tx.sequenceNo}`, { paymentMethod: method });
      } else {
        addDebit(GL_ACCOUNTS.CASH_DRAWER, amt, `تحصيل مبيعات نقدية - حركة #${tx.sequenceNo}`, { paymentMethod: 'CASH' });
      }
      addCredit(GL_ACCOUNTS.SALES_REVENUE, amt, `إيرادات مبيعات - حركة #${tx.sequenceNo}`);
    }
    // 2. Order Refunds
    else if (tx.direction === 'OUT' && (tx.accountingClass === 'ORDER_REFUND' || tx.sourceType === 'ORDER_REFUND')) {
      addDebit(GL_ACCOUNTS.SALES_REVENUE, amt, `ارتجاع مبيعات - حركة #${tx.sequenceNo}`);
      addCredit(GL_ACCOUNTS.CASH_DRAWER, amt, `صرف ارتجاع مبيعات نقداً - حركة #${tx.sequenceNo}`);
    }
    // 3. Supplier Payments
    else if (
      tx.direction === 'OUT' &&
      (tx.accountingClass === 'SUPPLIER_DEBT_PAYMENT' || tx.sourceType === 'SUPPLIER' || tx.sourceType === 'SUPPLIER_ACCOUNT_ENTRY')
    ) {
      addDebit(GL_ACCOUNTS.SUPPLIERS_PAYABLE, amt, `سداد مستحقات موردين نقداً - حركة #${tx.sequenceNo}`, { sourceId: tx.sourceId });
      addCredit(GL_ACCOUNTS.CASH_DRAWER, amt, `صرف نقدي من الدرج للمورد - حركة #${tx.sequenceNo}`);
    }
    // 4. Operating Expenses
    else if (tx.direction === 'OUT' && (tx.accountingClass === 'EXPENSE' || tx.sourceType === 'EXPENSE')) {
      addDebit(GL_ACCOUNTS.OPERATING_EXPENSES, amt, `مصروفات تشغيلية ونثرية - ${tx.description || tx.reason || ''} #${tx.sequenceNo}`);
      addCredit(GL_ACCOUNTS.CASH_DRAWER, amt, `صرف مصروفات نقدية من الدرج - حركة #${tx.sequenceNo}`);
    }
    // 5. Manual Float Adjustments (In / Out)
    else if (tx.sourceType === 'MANUAL') {
      if (tx.direction === 'IN') {
        addDebit(GL_ACCOUNTS.CASH_DRAWER, amt, `تغذية نقدية يدوية للدرج - حركة #${tx.sequenceNo}`);
        addCredit(GL_ACCOUNTS.CASH_FLOAT_CLEARING, amt, `تسوية إيداع عهدة نقدية - حركة #${tx.sequenceNo}`);
      } else {
        addDebit(GL_ACCOUNTS.CASH_FLOAT_CLEARING, amt, `تسوية سحب عهدة نقدية - حركة #${tx.sequenceNo}`);
        addCredit(GL_ACCOUNTS.CASH_DRAWER, amt, `سحب نقدي يدوي من الدرج - حركة #${tx.sequenceNo}`);
      }
    }
    // 6. Generic Fallback (Preserving Double-Entry Balance)
    else {
      if (tx.direction === 'IN') {
        addDebit(GL_ACCOUNTS.CASH_DRAWER, amt, `${tx.description || 'حركة واردة'} #${tx.sequenceNo}`);
        addCredit(GL_ACCOUNTS.CASH_FLOAT_CLEARING, amt, `تسوية وارد - حركة #${tx.sequenceNo}`);
      } else {
        addDebit(GL_ACCOUNTS.CASH_FLOAT_CLEARING, amt, `تسوية صادر - حركة #${tx.sequenceNo}`);
        addCredit(GL_ACCOUNTS.CASH_DRAWER, amt, `${tx.description || 'حركة صادرة'} #${tx.sequenceNo}`);
      }
    }
  }

  // 7. Reconciliation Shortage / Surplus at shift close
  if (shift.reconciliationDifference) {
    const diffStr = toApiString(shift.reconciliationDifference);
    const diffNum = compare(diffStr, '0');
    if (diffNum < 0) {
      // Shortage (عجز)
      const shortageAmt = subtract('0', diffStr);
      addDebit(GL_ACCOUNTS.CASH_SHORTAGE_EXPENSE, shortageAmt, `تسوية عجز نقدي بالصندوق لوردية ${shift.shiftNo}`);
      addCredit(GL_ACCOUNTS.CASH_DRAWER, shortageAmt, `تخفيض رصيد الصندوق لمطابقة العجز الفعلي لوردية ${shift.shiftNo}`);
    } else if (diffNum > 0) {
      // Surplus (فائض)
      const surplusAmt = diffStr;
      addDebit(GL_ACCOUNTS.CASH_DRAWER, surplusAmt, `زيادة رصيد الصندوق لمطابقة الفائض الفعلي لوردية ${shift.shiftNo}`);
      addCredit(GL_ACCOUNTS.CASH_SURPLUS_REVENUE, surplusAmt, `تسوية فائض نقدي بالصندوق لوردية ${shift.shiftNo}`);
    }
  }

  let finalLines = rawLines;

  // Aggregate by account for clean General Ledger Posting
  if (aggregateByAccount && rawLines.length > 0) {
    const accMap = new Map();
    for (const l of rawLines) {
      const existing = accMap.get(l.accountCode);
      if (!existing) {
        accMap.set(l.accountCode, {
          accountCode: l.accountCode,
          accountName: l.accountName,
          accountType: l.accountType,
          debit: l.debit,
          credit: l.credit,
          description: l.description
        });
      } else {
        existing.debit = toApiString(toDecimal128(add(existing.debit, l.debit)));
        existing.credit = toApiString(toDecimal128(add(existing.credit, l.credit)));
      }
    }
    finalLines = Array.from(accMap.values());
  }

  const shiftNo = shift.shiftNo || `SH-${String(shift._id).slice(-6)}`;
  const journalEntry = {
    journalEntryNo: `JV-SHIFT-${shiftNo}`,
    sourceModule: 'CASH_DRAWER',
    referenceType: 'CashDrawerShift',
    referenceId: String(shift._id),
    shiftNo,
    date: shift.closedAt || shift.openedAt || new Date(),
    currency: shift.currency || 'EGP',
    description: `قيد اليومية المحاسبي لإغلاق وردية الدرج ${shiftNo}`,
    status: 'POSTED',
    lines: finalLines
  };

  const balanceResult = verifyJournalBalance(journalEntry);
  journalEntry.totals = {
    totalDebit: balanceResult.totalDebit,
    totalCredit: balanceResult.totalCredit,
    isBalanced: balanceResult.isBalanced,
    difference: balanceResult.difference
  };

  return journalEntry;
}

/**
 * Loads shift and its transactions from database context and exports the verified journal entry.
 */
export async function exportShiftJournal(shiftId, context = {}) {
  const m = context.drawerModels ?? defaults;
  const shift = await m.CashDrawerShift.findById(shiftId).lean();
  if (!shift) {
    throw new ApiError({
      code: 'DRAWER_SHIFT_NOT_FOUND',
      status: 404,
      messageAr: 'الوردية غير موجودة'
    });
  }

  const transactions = await m.CashDrawerTransaction.find({ shiftId })
    .sort({ sequenceNo: 1 })
    .lean();

  const journalEntry = generateShiftJournalEntry(shift, transactions, context.options);

  if (!journalEntry.totals.isBalanced) {
    throw new ApiError({
      code: 'GL_JOURNAL_UNBALANCED',
      status: 500,
      messageAr: 'تعذر تصدير قيد اليومية لوجود عدم توازن بين المدين والدائن'
    });
  }

  return journalEntry;
}
