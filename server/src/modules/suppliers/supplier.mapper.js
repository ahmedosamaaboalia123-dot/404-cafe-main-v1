import { toApiString } from '../../platform/database/decimal.js';

export const toSupplierDto = (supplier) => ({
  id: String(supplier._id),
  name: supplier.name,
  contactPerson: supplier.contactPerson,
  phone: supplier.phone,
  city: supplier.city,
  status: supplier.status ?? 'ACTIVE',
  isArchived: supplier.status === 'ARCHIVED' || supplier.isArchived === true,
  createdAt: supplier.createdAt,
  updatedAt: supplier.updatedAt,
  version: supplier.version ?? 0
});

export const toAccountDto = (account) => ({
  supplierId: String(account.supplierId),
  currency: account.currency,
  debtBalance: toApiString(account.debtBalance),
  receivableBalance: toApiString(account.receivableBalance),
  version: account.version ?? 0
});

export const toEntryDto = (entry) => ({
  id: String(entry._id),
  supplierId: String(entry.supplierId),
  sequenceNo: entry.sequenceNo,
  kind: entry.kind,
  amount: toApiString(entry.amount),
  paymentMethod: entry.paymentMethod ?? 'CASH',
  referenceNo: entry.referenceNo ?? null,
  occurredOn: entry.occurredOn,
  recordedAt: entry.recordedAt,
  recordedBy: String(entry.recordedBy?._id ?? entry.recordedBy),
  recordedByName: entry.recordedBy?.name ?? null,
  updatedAt: entry.updatedAt ?? null,
  updatedBy: entry.updatedBy ? String(entry.updatedBy._id ?? entry.updatedBy) : null,
  updatedByName: entry.updatedBy?.name ?? null,
  notes: entry.notes ?? '',
  origin: entry.origin ?? 'MANUAL',
  invoiceId: entry.invoiceId ? String(entry.invoiceId) : null,
  invoiceNo: entry.invoiceNo ?? null,
  debtBalanceAfter: toApiString(entry.debtBalanceAfter),
  receivableBalanceAfter: toApiString(entry.receivableBalanceAfter),
  drawerTransactionId: entry.drawerTransactionId ? String(entry.drawerTransactionId) : null
});
