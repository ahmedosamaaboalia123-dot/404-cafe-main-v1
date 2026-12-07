import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { toApiString, toDecimal128 } from '../src/platform/database/decimal.js';
import {
  createPurchaseReturn,
  createReturnBody,
  getPurchaseReturnDetails,
  getPurchaseReturnPrintData,
  getPurchaseReturnsFinancialSummary,
  getPurchaseReturnsScreen,
  PurchaseReturn,
  PurchaseReturnItem,
  returnDto,
  returnsQuery,
  validateReceiptHasNoActiveReturns,
  validateReturnItems,
  voidPurchaseReturn
} from '../src/modules/purchase-returns/purchase-return.public-service.js';
import { INVENTORY_MOVEMENT_KINDS } from '../src/modules/inventory/inventory.constants.js';
import { SupplierAccountEntry } from '../src/modules/suppliers/supplier.models.js';
import { isRoomAllowed, resolveEventRooms } from '../src/modules/realtime/realtime.rooms.js';
const id = () => new mongoose.Types.ObjectId();
const chain = (value) => ({ session: async () => value });
const sequenceModel = () => ({ findOneAndUpdate: async () => ({ value: 1 }) });
function fixtures() {
  const materialId = id(),
    batchId = id(),
    supplierId = id();
  const material = {
    _id: materialId,
    name: 'بن',
    conversionFactor: toDecimal128('1000'),
    smallQuantityStep: toDecimal128('1')
  };
  const batch = {
    _id: batchId,
    materialId,
    supplierId,
    batchNumber: 'BAT-1',
    purchaseReceiptItemId: id(),
    materialSnapshot: { name: 'بن' },
    supplierSnapshot: { id: String(supplierId), name: 'مورد' },
    initialQuantitySmall: toDecimal128('1000'),
    remainingQuantitySmall: toDecimal128('1000'),
    initialInventoryValue: toDecimal128('300'),
    remainingInventoryValue: toDecimal128('300'),
    receivedOn: '2026-01-01',
    expiryOn: '2026-12-31',
    version: 0,
    save: vi.fn(async () => {
      batch.version += 1;
    })
  };
  return { material, batch };
}
describe('purchase return planning', () => {
  it('prices a partial return from the current value of its exact batch', async () => {
    const { material, batch } = fixtures();
    const [row] = await validateReturnItems(
      [
        {
          batchId: batch._id,
          quantityLarge: '0.25',
          reason: 'مرتجع للمورد',
          expectedBatchVersion: 0
        }
      ],
      {
        session: {},
        returnModels: {
          RawMaterialBatch: { find: () => chain([batch]) },
          RawMaterial: { find: () => chain([material]) }
        }
      }
    );
    expect(toApiString(row.quantitySmall)).toBe('250');
    expect(toApiString(row.value)).toBe('75');
    expect(toApiString(row.unitCost)).toBe('0.3');
  });
  it('rejects a quantity larger than the batch before writes', async () => {
    const { material, batch } = fixtures();
    await expect(
      validateReturnItems(
        [
          {
            batchId: batch._id,
            quantityLarge: '2',
            reason: 'مرتجع للمورد',
            expectedBatchVersion: 0
          }
        ],
        {
          session: {},
          returnModels: {
            RawMaterialBatch: { find: () => chain([batch]) },
            RawMaterial: { find: () => chain([material]) }
          }
        }
      )
    ).rejects.toMatchObject({ code: 'RETURN_EXCEEDS_BATCH_STOCK', status: 409 });
  });
  it('rejects a stale batch version caused by a simultaneous sale', async () => {
    const { material, batch } = fixtures();
    batch.version = 2;
    await expect(
      validateReturnItems(
        [
          {
            batchId: batch._id,
            quantityLarge: '1',
            reason: 'مرتجع للمورد',
            expectedBatchVersion: 1
          }
        ],
        {
          session: {},
          returnModels: {
            RawMaterialBatch: { find: () => chain([batch]) },
            RawMaterial: { find: () => chain([material]) }
          }
        }
      )
    ).rejects.toMatchObject({ code: 'RETURN_BATCH_VERSION_CONFLICT' });
  });
});
describe('purchase return execution', () => {
  it('atomically zeros the last batch value and links an immutable return item to its movement', async () => {
    const { material, batch } = fixtures(),
      headers = [],
      returnItems = [],
      movements = [];
    const models = {
      RawMaterialBatch: { find: () => chain([batch]) },
      RawMaterial: { find: () => chain([material]), updateOne: vi.fn() },
      PurchaseReturn: {
        create: async ([value]) => {
          const row = {
            _id: id(),
            status: 'RETURNED',
            currency: 'EGP',
            createdAt: new Date(),
            ...value
          };
          headers.push(row);
          return [row];
        }
      },
      PurchaseReturnItem: {
        create: async (rows) => {
          returnItems.push(...rows);
          return rows;
        }
      },
      InventoryMovement: {
        create: async ([value]) => {
          const row = { _id: id(), ...value };
          movements.push(row);
          return [row];
        }
      }
    };
    const input = {
      returnDate: '2026-09-11',
      items: [
        {
          batchId: batch._id,
          quantityLarge: '1',
          reason: 'إرجاع نهائي للمورد',
          expectedBatchVersion: 0
        }
      ]
    };
    const auditCreate = vi.fn(async ([value]) => [value]);
    const outboxCreate = vi.fn(async ([value]) => [value]);
    const result = await createPurchaseReturn(input, {
      session: {},
      actorId: id(),
      returnModels: models,
      sequenceModel: sequenceModel(),
      auditModel: { create: auditCreate },
      outboxModel: { create: outboxCreate }
    });
    expect(toApiString(batch.remainingQuantitySmall)).toBe('0');
    expect(toApiString(batch.remainingInventoryValue)).toBe('0');
    expect(result.movements[0].kind).toBe('PURCHASE_RETURN');
    expect(String(result.items[0].movementId)).toBe(String(result.movements[0]._id));
    expect(result.return.totalInventoryValue.toString()).toBe('300');
    expect(headers).toHaveLength(1);
    expect(returnItems).toHaveLength(1);
    expect(auditCreate).toHaveBeenCalledTimes(1);
    // `create` is called with the array form, so the event is the first element.
    expect(auditCreate.mock.calls[0][0][0].eventType).toBe('PURCHASE_RETURN_CREATED');
    expect(outboxCreate).toHaveBeenCalledTimes(1);
    expect(outboxCreate.mock.calls[0][0][0].eventType).toBe('purchase-return.created');
    await expect(
      createPurchaseReturn(input, {
        session: {},
        actorId: id(),
        returnModels: models,
        sequenceModel: sequenceModel(),
        auditModel: { create: async ([value]) => [value] },
        outboxModel: { create: async ([value]) => [value] }
      })
    ).rejects.toMatchObject({ code: 'RETURN_BATCH_VERSION_CONFLICT' });
    expect(headers).toHaveLength(1);
  });
  it('rejects mutation of a saved return document at the model boundary', async () => {
    await expect(
      PurchaseReturn.updateOne({ _id: id() }, { $set: { notes: 'changed' } })
    ).rejects.toThrow('PURCHASE_RETURN_IMMUTABLE');
  });

  it('RET-13 & RET-14: rejects mixing batches from multiple suppliers and rejects returnDate before batch receivedOn', async () => {
    const { material, batch } = fixtures();
    const batch2 = {
      ...batch,
      _id: id(),
      supplierId: id(),
      supplierSnapshot: { id: String(id()), name: 'مورد آخر' }
    };
    await expect(
      validateReturnItems(
        [
          { batchId: batch._id, quantityLarge: '0.1', reason: 'تالف', expectedBatchVersion: 0 },
          { batchId: batch2._id, quantityLarge: '0.1', reason: 'تالف', expectedBatchVersion: 0 }
        ],
        {
          session: {},
          returnModels: {
            RawMaterialBatch: { find: () => chain([batch, batch2]) },
            RawMaterial: { find: () => chain([material]) }
          }
        }
      )
    ).rejects.toMatchObject({ code: 'RETURN_MULTIPLE_SUPPLIERS_FORBIDDEN' });

    await expect(
      validateReturnItems(
        [{ batchId: batch._id, quantityLarge: '0.1', reason: 'تالف', expectedBatchVersion: 0 }],
        {
          session: {},
          returnDate: '2025-12-31', // before batch.receivedOn ('2026-01-01')
          returnModels: {
            RawMaterialBatch: { find: () => chain([batch]) },
            RawMaterial: { find: () => chain([material]) }
          }
        }
      )
    ).rejects.toMatchObject({ code: 'RETURN_DATE_BEFORE_RECEIPT' });
  });

  it('RET-01, RET-02 & RET-09: computes restockingFee/netRefundValue and settles supplier debt via supplierPort', async () => {
    const { material, batch } = fixtures();
    const settleReturnDebt = vi.fn(async () => ({ entry: { _id: id() } }));
    const models = {
      RawMaterialBatch: { find: () => chain([batch]) },
      RawMaterial: { find: () => chain([material]), updateOne: vi.fn() },
      PurchaseReturn: {
        create: async ([value]) => [{ _id: id(), status: 'RETURNED', currency: 'EGP', createdAt: new Date(), ...value }]
      },
      PurchaseReturnItem: { create: async (rows) => rows },
      InventoryMovement: { create: async ([value]) => [{ _id: id(), ...value }] }
    };

    const result = await createPurchaseReturn(
      {
        returnDate: '2026-09-11',
        settlementType: 'DEBT_DEDUCTION',
        restockingFee: '25',
        items: [
          {
            batchId: batch._id,
            quantityLarge: '1',
            reasonCode: 'DAMAGED',
            reason: 'تالف مصنعي',
            expectedBatchVersion: 0
          }
        ]
      },
      {
        session: {},
        actorId: id(),
        returnModels: models,
        supplierPort: { settleReturnDebt },
        sequenceModel: sequenceModel(),
        auditModel: { create: async ([v]) => [v] },
        outboxModel: { create: async ([v]) => [v] }
      }
    );

    expect(result.return.totalInventoryValue.toString()).toBe('300');
    expect(result.return.restockingFee.toString()).toBe('25');
    expect(result.return.netRefundValue.toString()).toBe('275');
    expect(settleReturnDebt).toHaveBeenCalledWith(
      batch.supplierId,
      expect.objectContaining({ amount: '275', origin: 'PURCHASE_RETURN' }),
      expect.any(Object)
    );
  });

  it('RET-C12: validates Zod schemas and executes CQRS queries via purchase-return.public-service', async () => {
    const validBody = createReturnBody.safeParse({
      returnDate: '2026-10-01',
      settlementType: 'DEBT_DEDUCTION',
      restockingFee: '10.50',
      items: [
        {
          batchId: String(id()),
          quantityLarge: '2',
          reasonCode: 'EXPIRED',
          reason: 'منتهي الصلاحية',
          expectedBatchVersion: 0
        }
      ]
    });
    expect(validBody.success).toBe(true);

    const validQuery = returnsQuery.safeParse({
      page: '1',
      limit: '10',
      search: 'RET-000001',
      reasonCode: 'DAMAGED'
    });
    expect(validQuery.success).toBe(true);

    const retId = id();
    const headerDoc = {
      _id: retId,
      returnNo: 'RET-000001',
      status: 'RETURNED',
      returnDate: '2026-10-01',
      currency: 'EGP',
      itemCount: 1,
      totalInventoryValue: toDecimal128('100'),
      restockingFee: toDecimal128('10'),
      netRefundValue: toDecimal128('90'),
      version: 0
    };
    const screenRes = await getPurchaseReturnsScreen(
      { page: 1, limit: 10 },
      {
        returnModels: {
          PurchaseReturn: {
            find: () => ({
              sort: () => ({
                skip: () => ({
                  limit: () => ({
                    lean: async () => [headerDoc]
                  })
                })
              })
            }),
            aggregate: async () => [
              {
                count: 1,
                totalItemsCount: 1,
                totalInventoryValue: toDecimal128('100'),
                netRefundValue: toDecimal128('90')
              }
            ]
          },
          PurchaseReturnItem: { distinct: async () => [retId] }
        }
      }
    );
    expect(screenRes.summary.count).toBe(1);
    expect(screenRes.summary.netRefundValue).toBe('90');
    expect(screenRes.returns[0].version).toBe(0);

    const detailRes = await getPurchaseReturnDetails(retId, {
      returnModels: {
        PurchaseReturn: { findById: () => ({ lean: async () => headerDoc }) },
        PurchaseReturnItem: {
          find: () => ({
            sort: () => ({
              lean: async () => []
            })
          })
        }
      }
    });
    expect(detailRes.return.returnNo).toBe('RET-000001');
    expect(returnDto(headerDoc).netRefundValue).toBe('90');

    const voidableHeader = {
      ...headerDoc,
      save: vi.fn(async () => {})
    };
    const voidRes = await voidPurchaseReturn(
      retId,
      { reason: 'إلغاء محاسبي' },
      {
        session: {},
        actorId: id(),
        returnModels: {
          PurchaseReturn: { findById: () => chain(voidableHeader) }
        }
      }
    );
    expect(voidRes.return.status).toBe('VOIDED');
    expect(voidRes.return.voidReason).toBe('إلغاء محاسبي');
    expect(voidableHeader.save).toHaveBeenCalled();
  });

  it('SP-59 (RET-D09, RET-D10, RET-D11, RET-D12, RET-S04, RET-S05, RET-S06, RET-S07): verifies OCC, priceVariance, outbox events, financial summary, and double-return guard', async () => {
    // RET-D09: PURCHASE_RETURN_RESTORE movement kind
    expect(INVENTORY_MOVEMENT_KINDS.PURCHASE_RETURN_RESTORE).toBe('PURCHASE_RETURN_RESTORE');
    // RET-D10: SupplierAccountEntry origin & paymentMethod enums
    expect(SupplierAccountEntry.schema.path('origin').enumValues).toContain('PURCHASE_RETURN');
    expect(SupplierAccountEntry.schema.path('paymentMethod').enumValues).toContain('CREDIT_NOTE');
    // RET-D12: Optimistic concurrency enabled on PurchaseReturn and PurchaseReturnItem
    expect(PurchaseReturn.schema.options.optimisticConcurrency).toBe(true);
    expect(PurchaseReturnItem.schema.options.optimisticConcurrency).toBe(true);

    // RET-S05: voidPurchaseReturn emits purchase-return.voided to outbox
    const retId = id();
    const outboxCreate = vi.fn(async ([v]) => [v]);
    const voidableHeader = {
      _id: retId,
      returnNo: 'RET-000009',
      status: 'RETURNED',
      totalInventoryValue: toDecimal128('200'),
      netRefundValue: toDecimal128('180'),
      save: vi.fn(async () => {})
    };
    await voidPurchaseReturn(
      retId,
      { reason: 'إلغاء مرتجع' },
      {
        session: {},
        actorId: id(),
        outboxModel: { create: outboxCreate },
        returnModels: {
          PurchaseReturn: { findById: () => chain(voidableHeader) }
        }
      }
    );
    expect(outboxCreate).toHaveBeenCalledTimes(1);
    expect(outboxCreate.mock.calls[0][0][0].eventType).toBe('purchase-return.voided');

    // RET-S06: getPurchaseReturnsFinancialSummary aggregates totals and priceVariance
    const finSummary = await getPurchaseReturnsFinancialSummary(
      { from: '2026-01-01', to: '2026-12-31' },
      {
        returnModels: {
          PurchaseReturn: {
            aggregate: async () => [
              {
                returnCount: 2,
                totalItemsCount: 3,
                totalInventoryValue: toDecimal128('500'),
                netRefundValue: toDecimal128('450'),
                restockingFee: toDecimal128('50'),
                priceVariance: toDecimal128('50')
              }
            ]
          }
        }
      }
    );
    expect(finSummary.returnCount).toBe(2);
    expect(finSummary.priceVariance).toBe('50');

    // RET-S07: validateReceiptHasNoActiveReturns blocks receipt with active return
    const purchaseItemId = id();
    await expect(
      validateReceiptHasNoActiveReturns([purchaseItemId], {
        session: {},
        returnModels: {
          PurchaseReturnItem: {
            find: () => chain([{ _id: id(), returnId: retId, purchaseItemId }])
          },
          PurchaseReturn: {
            find: () => chain([{ _id: retId, status: 'RETURNED' }])
          }
        }
      })
    ).rejects.toMatchObject({ code: 'PURCHASE_RECEIPT_HAS_ACTIVE_RETURNS', status: 409 });
  });

  it('SP-60 (RET-04, RET-D03, RET-S08): verifies restorative Void movement, timestamps/version, and supplier:${id} socket room routing', async () => {
    // RET-D03: timestamps & versionKey
    expect(PurchaseReturn.schema.options.timestamps).toBe(true);
    expect(PurchaseReturn.schema.options.versionKey).toBe('version');

    // RET-S08: resolveEventRooms includes supplier:${id}, admin:purchases, admin:suppliers, and material:${id}
    const suppId = String(id());
    const matId = String(id());
    const rooms = resolveEventRooms({
      aggregateType: 'PurchaseReturn',
      aggregateId: String(id()),
      payloadSafe: {
        supplierId: suppId,
        affectedMaterials: [matId]
      }
    });
    expect(rooms).toContain(`supplier:${suppId}`);
    expect(rooms).toContain('admin:purchases');
    expect(rooms).toContain('admin:suppliers');
    expect(rooms).toContain(`material:${matId}`);

    // RET-04: voidPurchaseReturn restores batch stock and records PURCHASE_RETURN_RESTORE movement
    const { batch } = fixtures();
    batch.remainingQuantitySmall = toDecimal128('750');
    batch.remainingInventoryValue = toDecimal128('225');
    const retId = id();
    const movId = id();
    const createdMovements = [];
    const voidableHeader = {
      _id: retId,
      returnNo: 'RET-000010',
      status: 'RETURNED',
      totalInventoryValue: toDecimal128('75'),
      netRefundValue: toDecimal128('75'),
      save: vi.fn(async () => {})
    };
    const voidRes = await voidPurchaseReturn(
      retId,
      { reason: 'إلغاء معكوس واستعادة المخزون' },
      {
        session: {},
        actorId: id(),
        sequenceModel: sequenceModel(),
        outboxModel: { create: async ([v]) => [v] },
        returnModels: {
          PurchaseReturn: { findById: () => chain(voidableHeader) },
          PurchaseReturnItem: {
            find: () =>
              chain([
                {
                  _id: id(),
                  returnId: retId,
                  batchId: batch._id,
                  materialId: batch.materialId,
                  quantitySmall: toDecimal128('250'),
                  totalInventoryValue: toDecimal128('75'),
                  movementId: movId
                }
              ])
          },
          RawMaterialBatch: { find: () => chain([batch]) },
          RawMaterial: { updateMany: vi.fn(async () => {}) },
          InventoryMovement: {
            create: async ([m]) => {
              const row = { _id: id(), ...m };
              createdMovements.push(row);
              return [row];
            }
          }
        }
      }
    );
    expect(toApiString(batch.remainingQuantitySmall)).toBe('1000');
    expect(toApiString(batch.remainingInventoryValue)).toBe('300');
    expect(createdMovements).toHaveLength(1);
    expect(createdMovements[0].kind).toBe('PURCHASE_RETURN_RESTORE');
    expect(voidRes.return.voidMovementIds).toHaveLength(1);
  });

  it('SP-61 (RET-07, RET-17, RET-19, RET-S03): verifies Gate Pass print data, vendorCreditNoteRef/rmaNumber, and Mod_Warnings integration', async () => {
    const { material, batch } = fixtures();
    const onBatchReturned = vi.fn();
    const models = {
      RawMaterialBatch: { find: () => chain([batch]) },
      RawMaterial: { find: () => chain([material]), updateOne: vi.fn() },
      PurchaseReturn: {
        create: async ([value]) => [
          { _id: id(), status: 'RETURNED', currency: 'EGP', createdAt: new Date(), ...value }
        ]
      },
      PurchaseReturnItem: { create: async (rows) => rows },
      InventoryMovement: { create: async ([value]) => [{ _id: id(), ...value }] }
    };

    const res = await createPurchaseReturn(
      {
        returnDate: '2026-09-12',
        vendorCreditNoteRef: 'CN-2026-500',
        rmaNumber: 'RMA-9001',
        items: [
          {
            batchId: batch._id,
            quantityLarge: '0.5',
            reasonCode: 'DAMAGED',
            reason: 'تلف عبوات شحن',
            expectedBatchVersion: 0
          }
        ]
      },
      {
        session: {},
        actorId: id(),
        returnModels: models,
        warningsPort: { onBatchReturned },
        sequenceModel: sequenceModel(),
        auditModel: { create: async ([v]) => [v] },
        outboxModel: { create: async ([v]) => [v] }
      }
    );

    expect(res.return.vendorCreditNoteRef).toBe('CN-2026-500');
    expect(res.return.rmaNumber).toBe('RMA-9001');
    expect(onBatchReturned).toHaveBeenCalledWith([String(material._id)]);

    // RET-07: Gate Pass in print data
    const printData = await getPurchaseReturnPrintData(res.return._id, {
      returnModels: {
        PurchaseReturn: { findById: () => ({ lean: async () => res.return }) },
        PurchaseReturnItem: {
          find: () => ({
            sort: () => ({
              lean: async () => res.items
            })
          })
        }
      }
    });
    expect(printData.gatePassNo).toBe(`GP-${res.return.returnNo}`);
    expect(printData.vendorCreditNoteRef).toBe('CN-2026-500');
    expect(printData.rmaNumber).toBe('RMA-9001');
  });

  it('SP-62 (RET-12, RET-D08, RET-S01): verifies high-value return forensic audit flag, void audit fields, and admin:purchases / admin:purchase-returns room access', async () => {
    // RET-S01: Employee with purchase-returns.read can join admin:purchases and admin:purchase-returns
    const returnReader = { kind: 'employee', actorId: String(id()), permissions: ['purchase-returns.read'] };
    expect(isRoomAllowed('admin:purchases', returnReader)).toBe(true);
    expect(isRoomAllowed('admin:purchase-returns', returnReader)).toBe(true);
    expect(isRoomAllowed(`aggregate:PurchaseReturn:${id()}`, returnReader)).toBe(true);

    // RET-12 & RET-D08: High-value return triggers WARN severity and HIGH_VALUE_RETURN_REVIEW flag
    const { material, batch } = fixtures();
    batch.initialInventoryValue = toDecimal128('6000');
    batch.remainingInventoryValue = toDecimal128('6000');
    const auditCreate = vi.fn(async ([v]) => [v]);
    const models = {
      RawMaterialBatch: { find: () => chain([batch]) },
      RawMaterial: { find: () => chain([material]), updateOne: vi.fn() },
      PurchaseReturn: {
        create: async ([value]) => [
          { _id: id(), status: 'RETURNED', currency: 'EGP', createdAt: new Date(), ...value }
        ]
      },
      PurchaseReturnItem: { create: async (rows) => rows },
      InventoryMovement: { create: async ([value]) => [{ _id: id(), ...value }] }
    };

    const res = await createPurchaseReturn(
      {
        returnDate: '2026-09-15',
        items: [
          {
            batchId: batch._id,
            quantityLarge: '1',
            reasonCode: 'QUALITY_DEFECT',
            reason: 'عيب جودة شامل في الدفعة الكبيرة',
            expectedBatchVersion: 0
          }
        ]
      },
      {
        session: {},
        actorId: id(),
        returnModels: models,
        sequenceModel: sequenceModel(),
        auditModel: { create: auditCreate },
        outboxModel: { create: async ([v]) => [v] }
      }
    );

    expect(res.return.isHighValueReturn).toBe(true);
    expect(returnDto(res.return).isHighValueReturn).toBe(true);
    expect(auditCreate).toHaveBeenCalledTimes(1);
    const auditPayload = auditCreate.mock.calls[0][0][0];
    expect(auditPayload.severity).toBe('WARN');
    expect(auditPayload.metadataSafe.isHighValueReturn).toBe(true);
    expect(auditPayload.metadataSafe.fraudFlag).toBe('HIGH_VALUE_RETURN_REVIEW');
  });
});
