import { DateTime } from 'luxon';
import { compare, toApiString, toDecimal128 } from '../../platform/database/decimal.js';
import { ApiError } from '../../platform/http/api-error.js';
import { SupplierAccountEntry } from '../suppliers/supplier.models.js';
import { payDebt, recordSupplierDebtFromPurchase } from '../suppliers/supplier.service.js';

/**
 * PUR-S08 (XMOD-15) & PUR-F20:
 * Cross-module contract for settling Supplier Purchase Invoices via Supplier Account
 * and Cash Drawer / Bank / Digital Wallets (Full, Partial/Deposit, or Credit).
 */
export async function settleRegisteredPurchaseInvoice(
  invoice,
  { postAsDebt = false, paidAmount = '0', paymentMethod = 'CREDIT', occurredOn },
  context = {}
) {
  if (!invoice || invoice.status !== 'REGISTERED') {
    return null;
  }

  const normalizedPaid = String(paidAmount || '0').trim() || '0';
  const hasPayment = compare(normalizedPaid, '0') > 0;
  if (!postAsDebt && !hasPayment) {
    return null;
  }

  // Structural guard against double-settlement of the same supplier purchase invoice
  if (!context.supplierPort && invoice._id) {
    const existingDebt = await SupplierAccountEntry.exists({
      invoiceId: invoice._id,
      kind: 'DEBT',
      origin: 'PURCHASE_INVOICE'
    }).session(context.session);
    if (existingDebt) {
      return null;
    }
  }

  const subtotalStr = toApiString(invoice.subtotal);
  if (hasPayment && compare(normalizedPaid, subtotalStr) > 0) {
    throw new ApiError({
      code: 'PAYMENT_EXCEEDS_INVOICE_TOTAL',
      status: 422,
      messageAr: 'المبلغ المدفوع يتجاوز إجمالي فاتورة المورد'
    });
  }

  const effectiveDate = occurredOn || DateTime.now().setZone('Africa/Cairo').toISODate();
  const recordDebtFn =
    context.supplierPort?.recordDebtFromPurchase ?? recordSupplierDebtFromPurchase;
  const payDebtFn = context.supplierPort?.payDebt ?? payDebt;

  // 1. Record full invoice obligation on Supplier Account
  // Omit operationRequestId on sub-entries because SupplierAccountEntry enforces a unique sparse index
  // on operationRequestId, while a single purchase registration transaction may write both DEBT and
  // DEBT_PAYMENT entries (or settle multiple supplier invoices in registerMany). Idempotency is already
  // guaranteed by the outer idempotentAsyncHandler + ACID transaction.
  const entryContext = { ...context, operationRequestId: undefined };

  const debtRecord = await recordDebtFn(
    {
      supplierId: invoice.supplierId,
      invoiceNo: invoice.invoiceNo,
      invoiceId: invoice._id,
      amount: subtotalStr,
      occurredOn: effectiveDate
    },
    entryContext
  );

  // 2. If partial/deposit or full immediate payment is specified, settle via Cash Drawer or Bank/Wallet
  let paymentRecord = null;
  const resolvedMethod = hasPayment
    ? paymentMethod === 'CREDIT'
      ? 'CASH'
      : paymentMethod
    : 'CREDIT';

  if (hasPayment) {
    paymentRecord = await payDebtFn(
      invoice.supplierId,
      {
        amount: normalizedPaid,
        occurredOn: effectiveDate,
        paymentMethod: resolvedMethod,
        origin: 'PURCHASE_INVOICE',
        invoiceId: invoice._id,
        invoiceNo: invoice.invoiceNo,
        notes:
          compare(normalizedPaid, subtotalStr) === 0
            ? `سداد فوري كامل لفاتورة مشتريات رقم ${invoice.invoiceNo}`
            : `سداد جزئي / عربون لفاتورة مشتريات رقم ${invoice.invoiceNo}`
      },
      entryContext
    );
  }

  // 3. Update invoice settlement metadata
  invoice.paidAmount = toDecimal128(hasPayment ? normalizedPaid : '0');
  invoice.paymentMethod = resolvedMethod;
  invoice.paymentStatus = !hasPayment
    ? 'UNPAID'
    : compare(normalizedPaid, subtotalStr) === 0
      ? 'PAID'
      : 'PARTIALLY_PAID';

  if (typeof invoice.save === 'function') {
    await invoice.save({ session: context.session });
  }

  return {
    invoiceId: String(invoice._id),
    invoiceNo: invoice.invoiceNo,
    subtotal: subtotalStr,
    paidAmount: hasPayment ? normalizedPaid : '0',
    paymentMethod: invoice.paymentMethod,
    paymentStatus: invoice.paymentStatus,
    debtEntryId: debtRecord?.entry?._id ? String(debtRecord.entry._id) : null,
    paymentEntryId: paymentRecord?.entry?._id ? String(paymentRecord.entry._id) : null,
    drawerTransactionId: paymentRecord?.drawerTransaction?.transaction?._id
      ? String(paymentRecord.drawerTransaction.transaction._id)
      : null
  };
}
