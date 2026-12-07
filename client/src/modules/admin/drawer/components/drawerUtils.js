export const IN_TYPES = new Set([
  'SALES',
  'COLLECTION',
  'IN',
  'ORDER_PAYMENT',
  'DELIVERY_CASH',
  'SUPPLIER_RECEIVABLE_COLLECTION',
  'OTHER_INCOME'
]);

export const money = new Intl.NumberFormat('ar-EG', { style: 'currency', currency: 'EGP' });

export const formatDrawerDate = (value) =>
  value ? new Date(value).toLocaleString('ar-EG') : '—';

export function drawerTotals(shift) {
  const transactions = shift?.transactions?.items || shift?.transactions || [];
  const incoming = Number(
    shift?.totalCashIn ??
      shift?.cashIn ??
      transactions
        .filter(
          (item) =>
            item.direction === 'IN' ||
            IN_TYPES.has(item.type) ||
            IN_TYPES.has(item.accountingClass)
        )
        .reduce((sum, item) => sum + Number(item.amount || 0), 0)
  );
  const outgoing = Number(
    shift?.totalCashOut ??
      shift?.cashOut ??
      transactions
        .filter(
          (item) =>
            item.direction === 'OUT' ||
            (!item.direction && !IN_TYPES.has(item.type) && !IN_TYPES.has(item.accountingClass))
        )
        .reduce((sum, item) => sum + Number(item.amount || 0), 0)
  );
  const balance = Number(
    shift?.expectedClosingBalance ??
      shift?.expectedBalance ??
      Number(shift?.openingBalance || 0) + incoming - outgoing
  );
  return { incoming, outgoing, balance };
}
