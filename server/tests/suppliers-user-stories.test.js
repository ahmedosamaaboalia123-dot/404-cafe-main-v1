import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { toApiString, toDecimal128 } from '../src/platform/database/decimal.js';
import {
  collectReceivable,
  createSupplier,
  deleteSupplier,
  payDebt,
  recordDebt,
  recordReceivable,
  deleteSupplierEntry,
  updateSupplierEntry,
  updateSupplier
} from '../src/modules/suppliers/supplier.service.js';
import {
  getSupplierDetails,
  getSuppliersScreen,
  listSupplierEntries
} from '../src/modules/suppliers/supplier.queries.js';
import {
  createSupplierBody,
  updateSupplierBody,
  deleteSupplierBody,
  createEntryBody,
  updateEntryBody,
  deleteEntryBody
} from '../src/modules/suppliers/supplier.validation.js';

const id = () => new mongoose.Types.ObjectId();
const chain = (value) => ({ session: async () => value, lean: async () => value });

function settlementPortMock(extra = {}) {
  return vi.fn(async (request) => ({
    transaction: { _id: id(), ...request, balanceAfter: '1500', ...extra },
    shift: { _id: id(), version: 1 }
  }));
}

function buildTestContext({
  debt = '0',
  receivable = '0',
  supplierVersion = 0,
  accountVersion = 0,
  drawerPort,
  entriesList = []
} = {}) {
  const supplierId = id();
  const entries = [...entriesList];
  const account = {
    _id: id(),
    supplierId,
    version: accountVersion,
    currency: 'EGP',
    debtBalance: toDecimal128(debt),
    receivableBalance: toDecimal128(receivable),
    debtLedgerBalance: toDecimal128(debt),
    receivableLedgerBalance: toDecimal128(receivable),
    markModified: vi.fn(),
    save: vi.fn(async () => {
      account.version += 1;
    })
  };

  const supplier = {
    _id: supplierId,
    name: 'شركة الأهرام للبن',
    normalizedName: 'شركة الاهرام للبن',
    contactPerson: 'محمد علي',
    phone: '01012345678',
    phoneNormalized: '+201012345678',
    city: 'القاهرة',
    version: supplierVersion,
    markModified: vi.fn(),
    save: vi.fn(async () => {
      supplier.version += 1;
    })
  };

  const models = {
    Supplier: {
      findById: (sid) => chain(String(sid) === String(supplier._id) ? supplier : null),
      findOne: (filter) => chain(
        (filter._id ? String(filter._id) === String(supplier._id) : true) &&
        (filter.version !== undefined ? filter.version === supplier.version : true)
          ? supplier
          : null
      ),
      create: async ([val]) => [{ _id: supplierId, version: 0, createdAt: new Date(), ...val }],
      deleteOne: vi.fn(async () => ({ deletedCount: 1 }))
    },
    SupplierAccount: {
      findOne: (filter) => chain(
        (filter.supplierId ? String(filter.supplierId) === String(supplierId) : true) &&
        (filter.version !== undefined ? filter.version === account.version : true)
          ? account
          : null
      ),
      create: async ([val]) => [{ _id: id(), version: 0, ...val }],
      deleteOne: vi.fn(async () => ({ deletedCount: 1 }))
    },
    SupplierAccountEntry: {
      create: async ([val]) => {
        const row = { ...val, _id: val._id ?? id(), save: vi.fn() };
        entries.push(row);
        return [row];
      },
      findById: (eid) => chain(entries.find((r) => String(r._id) === String(eid))),
      find: (filter = {}) => ({
        sort: () => chain(entries),
        skip: () => ({ limit: () => ({ lean: async () => entries }) }),
        lean: async () => entries
      }),
      countDocuments: () => chain(entries.length),
      bulkWrite: vi.fn(async (writes) => writes),
      deleteOne: async ({ _id: targetId }) => {
        const idx = entries.findIndex((r) => String(r._id) === String(targetId));
        if (idx >= 0) entries.splice(idx, 1);
      }
    }
  };

  const context = {
    session: {},
    actorType: 'EMPLOYEE',
    actorId: id(),
    requestId: 'req-test-1',
    businessDate: '2026-11-04',
    currency: 'EGP',
    models,
    drawerPort,
    auditModel: { create: async ([v]) => [v] },
    sequenceModel: { findOneAndUpdate: async () => ({ value: 1 }) },
    outboxModel: { create: async ([v]) => [v] }
  };

  return { context, account, supplier, entries, models };
}

describe('Suppliers Deep User Story Verification Suite', () => {

  // ==========================================
  // US-01: Create Supplier
  // ==========================================
  describe('US-01: Create Supplier (إضافة مورد جديد)', () => {
    it('US-01.1: Successfully creates supplier, normalizes Egyptian phone and name, and initializes 0 balances', async () => {
      const state = buildTestContext();
      const payload = {
        name: 'مطاحن البن الذهبي',
        contactPerson: 'إبراهيم حسن',
        phone: '012 3456 7890',
        city: 'الإسكندرية'
      };

      const valid = createSupplierBody.parse(payload);
      const result = await createSupplier(valid, state.context);

      expect(result.supplier.name).toBe('مطاحن البن الذهبي');
      expect(result.supplier.phoneNormalized).toBe('+201234567890');
      expect(toApiString(result.account.debtBalance)).toBe('0');
      expect(toApiString(result.account.receivableBalance)).toBe('0');
    });

    it('US-01.2: Validation rejects invalid input (name < 2 chars, phone < 7 chars)', () => {
      expect(() => createSupplierBody.parse({
        name: 'أ',
        contactPerson: 'حسن',
        phone: '01012345678',
        city: 'القاهرة'
      })).toThrow();

      expect(() => createSupplierBody.parse({
        name: 'شركة',
        contactPerson: 'حسن',
        phone: '12345',
        city: 'القاهرة'
      })).toThrow();
    });
  });

  // ==========================================
  // US-04: Edit Supplier Info
  // ==========================================
  describe('US-04: Update Supplier Info (تعديل بيانات المورد)', () => {
    it('US-04.1: Successfully updates details and handles optimistic concurrency', async () => {
      const state = buildTestContext({ supplierVersion: 2 });
      const patch = {
        name: 'شركة الأهرام المحدودة',
        contactPerson: 'علي محمود',
        phone: '01112223334',
        expectedVersion: 2
      };

      const valid = updateSupplierBody.parse(patch);
      const res = await updateSupplier(state.supplier._id, valid, state.context);

      expect(res.supplier.name).toBe('شركة الأهرام المحدودة');
      expect(res.supplier.phoneNormalized).toBe('+201112223334');
      expect(state.supplier.version).toBe(3);
    });

    it('US-04.2: Throws 409 conflict when expectedVersion is stale', async () => {
      const state = buildTestContext({ supplierVersion: 3 });
      const patch = { name: 'تعديل قديم', expectedVersion: 2 };

      await expect(
        updateSupplier(state.supplier._id, patch, state.context)
      ).rejects.toMatchObject({ code: 'SUPPLIER_VERSION_CONFLICT', status: 409 });
    });
  });

  // ==========================================
  // US-05: Delete Supplier (Blockers)
  // ==========================================
  describe('US-05: Delete Supplier (حذف المورد وحواجز الأمان)', () => {
    it('US-05.1: Allows deletion when supplier is completely clean (no balance, no entries, no linked records)', async () => {
      const state = buildTestContext({ debt: '0', receivable: '0', supplierVersion: 1 });
      state.context.supplierDeleteModels = {};

      const res = await deleteSupplier(state.supplier._id, { expectedVersion: 1, reason: 'مورد مكرر' }, state.context);
      expect(res.deleted).toBe(true);
    });

    it('US-05.2: Blocks deletion if debtBalance > 0', async () => {
      const state = buildTestContext({ debt: '150.00', receivable: '0' });
      state.context.supplierDeleteModels = {};

      await expect(
        deleteSupplier(state.supplier._id, { expectedVersion: 0, reason: 'حذف' }, state.context)
      ).rejects.toMatchObject({
        code: 'SUPPLIER_DELETE_BLOCKED',
        status: 409,
        details: { blockers: expect.objectContaining({ debtBalance: '150' }) }
      });
    });

    it('US-05.3: Blocks deletion if receivableBalance > 0', async () => {
      const state = buildTestContext({ debt: '0', receivable: '75.50' });
      state.context.supplierDeleteModels = {};

      await expect(
        deleteSupplier(state.supplier._id, { expectedVersion: 0, reason: 'حذف' }, state.context)
      ).rejects.toMatchObject({
        code: 'SUPPLIER_DELETE_BLOCKED',
        status: 409,
        details: { blockers: expect.objectContaining({ receivableBalance: '75.5' }) }
      });
    });

    it('US-05.4: Blocks deletion if historical entries exist even if balance is 0', async () => {
      const existingEntry = { _id: id(), kind: 'DEBT', amount: toDecimal128('100') };
      const state = buildTestContext({ debt: '0', receivable: '0', entriesList: [existingEntry] });
      state.context.supplierDeleteModels = {};

      await expect(
        deleteSupplier(state.supplier._id, { expectedVersion: 0, reason: 'حذف' }, state.context)
      ).rejects.toMatchObject({
        code: 'SUPPLIER_DELETE_BLOCKED',
        status: 409,
        details: { blockers: expect.objectContaining({ entries: 1 }) }
      });
    });

    it('US-05.5: Blocks deletion if linked to raw materials, purchases, or invoices', async () => {
      const state = buildTestContext({ debt: '0', receivable: '0' });
      state.context.supplierDeleteModels = {
        RawMaterial: { countDocuments: () => chain(2) },
        RawMaterialBatch: { countDocuments: () => chain(0) },
        PurchaseItem: { countDocuments: () => chain(5) },
        SupplierPurchaseInvoice: { countDocuments: () => chain(1) },
        PurchaseReturnItem: { countDocuments: () => chain(0) },
        CashDrawerTransaction: { countDocuments: () => chain(0) }
      };

      await expect(
        deleteSupplier(state.supplier._id, { expectedVersion: 0, reason: 'حذف' }, state.context)
      ).rejects.toMatchObject({
        code: 'SUPPLIER_DELETE_BLOCKED',
        status: 409,
        details: {
          blockers: expect.objectContaining({
            materials: 2,
            purchaseItems: 5,
            invoices: 1
          })
        }
      });
    });
  });

  // ==========================================
  // US-06 & US-07: Record Debt & Receivable
  // ==========================================
  describe('US-06 & US-07: Manual Debt and Receivable Entries', () => {
    it('US-06: Records Debt without affecting Cash Drawer', async () => {
      const state = buildTestContext({ debt: '0' });
      const entry = await recordDebt(state.supplier._id, {
        amount: '250.50',
        occurredOn: '2026-11-04',
        expectedAccountVersion: 0,
        notes: 'فاتورة بن يدوي'
      }, state.context);

      expect(toApiString(entry.account.debtBalance)).toBe('250.5');
      expect(entry.drawerTransaction).toBeNull();
      expect(state.entries).toHaveLength(1);
      expect(state.entries[0].kind).toBe('DEBT');
    });

    it('US-07: Records Receivable without affecting Cash Drawer', async () => {
      const state = buildTestContext({ receivable: '0', accountVersion: 1 });
      const entry = await recordReceivable(state.supplier._id, {
        amount: '120.00',
        occurredOn: '2026-11-04',
        expectedAccountVersion: 1,
        notes: 'مرتجع نقليات'
      }, state.context);

      expect(toApiString(entry.account.receivableBalance)).toBe('120');
      expect(entry.drawerTransaction).toBeNull();
      expect(state.entries).toHaveLength(1);
      expect(state.entries[0].kind).toBe('RECEIVABLE');
    });
  });

  // ==========================================
  // US-08: Pay Debt Cash
  // ==========================================
  describe('US-08: Pay Debt Cash (سداد دين نقدًا من الدرج)', () => {
    it('US-08.1: Successfully pays debt, decreases debt, and triggers cash OUT in drawer', async () => {
      const drawerPort = { createSupplierSettlement: settlementPortMock() };
      const state = buildTestContext({ debt: '300.00', drawerPort });

      const res = await payDebt(state.supplier._id, {
        amount: '100.00',
        occurredOn: '2026-11-04',
        expectedAccountVersion: 0,
        notes: 'دفعة نقدية'
      }, state.context);

      expect(toApiString(res.account.debtBalance)).toBe('200');
      expect(drawerPort.createSupplierSettlement).toHaveBeenCalledWith(
        expect.objectContaining({
          direction: 'OUT',
          amount: '100',
          sourceType: 'SUPPLIER_ACCOUNT_ENTRY'
        }),
        expect.any(Object)
      );
      expect(res.drawerTransaction).toBeDefined();
    });

    it('US-08.2: Rejects payment when amount exceeds debt balance (PAYMENT_EXCEEDS_DEBT)', async () => {
      const drawerPort = { createSupplierSettlement: settlementPortMock() };
      const state = buildTestContext({ debt: '100.00', drawerPort });

      await expect(
        payDebt(state.supplier._id, {
          amount: '100.01',
          occurredOn: '2026-11-04',
          expectedAccountVersion: 0
        }, state.context)
      ).rejects.toMatchObject({
        code: 'PAYMENT_EXCEEDS_DEBT',
        status: 409
      });

      expect(drawerPort.createSupplierSettlement).not.toHaveBeenCalled();
    });

    it('US-08.3: Rejects payment when drawer service is unavailable (503)', async () => {
      const state = buildTestContext({ debt: '100.00' }); // no drawerPort

      await expect(
        payDebt(state.supplier._id, {
          amount: '50.00',
          occurredOn: '2026-11-04',
          expectedAccountVersion: 0
        }, state.context)
      ).rejects.toMatchObject({
        code: 'DRAWER_SERVICE_UNAVAILABLE',
        status: 503
      });
    });
  });

  // ==========================================
  // US-09: Collect Receivable Cash
  // ==========================================
  describe('US-09: Collect Receivable Cash (تحصيل مستحق نقدًا في الدرج)', () => {
    it('US-09.1: Successfully collects receivable and triggers cash IN in drawer', async () => {
      const drawerPort = { createSupplierSettlement: settlementPortMock() };
      const state = buildTestContext({ receivable: '200.00', drawerPort });

      const res = await collectReceivable(state.supplier._id, {
        amount: '80.00',
        occurredOn: '2026-11-04',
        expectedAccountVersion: 0
      }, state.context);

      expect(toApiString(res.account.receivableBalance)).toBe('120');
      expect(drawerPort.createSupplierSettlement).toHaveBeenCalledWith(
        expect.objectContaining({
          direction: 'IN',
          amount: '80'
        }),
        expect.any(Object)
      );
    });

    it('US-09.2: Rejects collection when amount exceeds receivable balance', async () => {
      const drawerPort = { createSupplierSettlement: settlementPortMock() };
      const state = buildTestContext({ receivable: '50.00', drawerPort });

      await expect(
        collectReceivable(state.supplier._id, {
          amount: '50.01',
          occurredOn: '2026-11-04',
          expectedAccountVersion: 0
        }, state.context)
      ).rejects.toMatchObject({
        code: 'COLLECTION_EXCEEDS_RECEIVABLE',
        status: 409
      });
    });
  });

  // ==========================================
  // US-10: Update Entry
  // ==========================================
  describe('US-10: Update Account Entry (تعديل قيد مالي سابق)', () => {
    it('US-10.1: Updates entry amount and recalculates account balance correctly', async () => {
      const state = buildTestContext({ debt: '100.00' });
      const entryId = id();
      const debtEntry = {
        _id: entryId,
        supplierId: state.supplier._id,
        kind: 'DEBT',
        amount: toDecimal128('100.00'),
        occurredOn: '2026-11-01',
        sequenceNo: 1,
        save: vi.fn()
      };
      state.entries.push(debtEntry);

      const res = await updateSupplierEntry(entryId, {
        amount: '130.00',
        occurredOn: '2026-11-01',
        reason: 'تصحيح زيادة الفاتورة',
        expectedAccountVersion: 0
      }, state.context);

      expect(toApiString(res.account.debtBalance)).toBe('130');
    });

    it('US-10.2: Updates cash payment entry and notifies drawer port', async () => {
      const drawerPort = {
        createSupplierSettlement: settlementPortMock(),
        changeSupplierSettlement: vi.fn(async () => null)
      };
      const state = buildTestContext({ debt: '50.00', drawerPort });
      const entryId = id();
      const paymentEntry = {
        _id: entryId,
        supplierId: state.supplier._id,
        kind: 'DEBT_PAYMENT',
        amount: toDecimal128('50.00'),
        occurredOn: '2026-11-01',
        drawerTransactionId: id(),
        sequenceNo: 1,
        save: vi.fn()
      };
      state.entries.push(paymentEntry);

      await updateSupplierEntry(entryId, {
        amount: '60.00',
        occurredOn: '2026-11-01',
        reason: 'تعديل قيمة السداد',
        expectedAccountVersion: 0
      }, state.context);

      expect(drawerPort.changeSupplierSettlement).toHaveBeenCalledWith(
        expect.objectContaining({
          entryId,
          amount: '60.00',
          deleting: false,
          reason: 'تعديل قيمة السداد'
        }),
        expect.anything()
      );
    });
  });

  // ==========================================
  // US-11: Delete Entry
  // ==========================================
  describe('US-11: Delete Account Entry (حذف قيد مالي)', () => {
    it('US-11.1: Deleting a debt entry reverses balance effect', async () => {
      const state = buildTestContext({ debt: '150.00' });
      const entryId = id();
      const debtEntry = {
        _id: entryId,
        supplierId: state.supplier._id,
        kind: 'DEBT',
        amount: toDecimal128('150.00'),
        occurredOn: '2026-11-01',
        sequenceNo: 1,
        save: vi.fn()
      };
      state.entries.push(debtEntry);

      const res = await deleteSupplierEntry(entryId, {
        reason: 'قيد خاطئ',
        expectedAccountVersion: 0
      }, state.context);

      expect(res.deleted).toBe(true);
      expect(toApiString(res.account.debtBalance)).toBe('0');
      expect(state.entries).toHaveLength(0);
    });

    it('US-11.2: Deleting a cash payment reverses debt deduction and notifies drawer', async () => {
      const drawerPort = {
        createSupplierSettlement: settlementPortMock(),
        changeSupplierSettlement: vi.fn(async () => null)
      };
      const state = buildTestContext({ debt: '20.00', drawerPort });
      const entryId = id();
      const paymentEntry = {
        _id: entryId,
        supplierId: state.supplier._id,
        kind: 'DEBT_PAYMENT',
        amount: toDecimal128('80.00'),
        drawerTransactionId: id(),
        occurredOn: '2026-11-01',
        sequenceNo: 1,
        save: vi.fn()
      };
      state.entries.push(paymentEntry);

      const res = await deleteSupplierEntry(entryId, {
        reason: 'إلغاء السداد',
        expectedAccountVersion: 0
      }, state.context);

      expect(res.deleted).toBe(true);
      expect(toApiString(res.account.debtBalance)).toBe('100');
      expect(drawerPort.changeSupplierSettlement).toHaveBeenCalledWith(
        expect.objectContaining({
          entryId,
          deleting: true
        }),
        expect.anything()
      );
    });
  });

});
