import mongoose from 'mongoose';
import { nextSequence } from '../../platform/database/sequence.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { ApiError } from '../../platform/http/api-error.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import {
  add,
  divide,
  multiply,
  roundMoney,
  toApiString
} from '../../platform/database/decimal.js';
import { calculateCompositeYieldAndCost, cairoToday } from './inventory-domain.core.js';
import {
  RawMaterial,
  RawMaterialBatch,
  InventoryMovement
} from './inventory.models.js';
import { consumeFromBatch, createBatchFromPurchase } from './inventory.service.js';

const defaults = { RawMaterial, RawMaterialBatch, InventoryMovement };

/**
 * INV-S05: Composite Raw Material Preparation Service (Internal Manufacturing Engine)
 */
export async function prepareCompositeMaterial(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.models ?? defaults;
      const compositeMaterial = await models.RawMaterial.findById(input.compositeMaterialId).session(tx.session);
      if (!compositeMaterial || !compositeMaterial.isComposite) {
        throw new ApiError({
          code: 'INVALID_COMPOSITE_MATERIAL',
          status: 404,
          messageAr: 'المادة المركبة غير موجودة أو ليست معرفة كمادة مركبة'
        });
      }

      // 1. Consume required raw ingredients
      let totalConsumedValue = '0';
      let totalConsumedQuantitySmall = '0';
      const consumptionMovements = [];

      for (const ingredient of input.ingredients) {
        const batch = await models.RawMaterialBatch.findById(ingredient.batchId).session(tx.session);
        if (!batch) {
          throw new ApiError({
            code: 'INGREDIENT_BATCH_NOT_FOUND',
            status: 404,
            messageAr: 'إحدى دفعات المكونات غير موجودة'
          });
        }

        const consumed = await consumeFromBatch(
          batch,
          ingredient.quantitySmall,
          {
            kind: 'COMPOSITE_PREP_CONSUMPTION',
            type: 'COMPOSITE_PREP',
            id: String(compositeMaterial._id),
            occurredOn: input.preparationDate || cairoToday(),
            reason: `تحضير مادة مركبة: ${compositeMaterial.name}`
          },
          { ...context, ...tx, models }
        );

        totalConsumedValue = add(totalConsumedValue, consumed.inventoryValue);
        totalConsumedQuantitySmall = add(totalConsumedQuantitySmall, ingredient.quantitySmall);
        consumptionMovements.push(consumed.movement);
      }

      // 2. Pure domain calculation for cost and yield
      const { totalCost, totalOutputSmall, unitCostSmall } = calculateCompositeYieldAndCost({
        consumedBatchesValue: totalConsumedValue,
        additionalCosts: input.additionalCosts || '0',
        consumedQuantitiesSmall: totalConsumedQuantitySmall,
        unregisteredMaterialQuantitySmall: input.unregisteredMaterialQuantitySmall || '0'
      });

      // 3. Register the new prepared batch
      const largeUnitPrice = roundMoney(multiply(unitCostSmall, compositeMaterial.conversionFactor));
      const quantityLarge = toApiString(divide(totalOutputSmall, compositeMaterial.conversionFactor, 6));

      const batchResult = await createBatchFromPurchase(
        {
          materialId: compositeMaterial._id,
          supplierId: compositeMaterial.supplierId || new mongoose.Types.ObjectId('000000000000000000000000'),
          supplierName: 'إنتاج داخلي',
          batchNumber: input.batchNumber,
          quantityLarge: toApiString(quantityLarge),
          largeUnitPrice: toApiString(largeUnitPrice),
          receivedOn: input.preparationDate || cairoToday(),
          expiryOn: input.expiryOn || null
        },
        { ...context, ...tx, models }
      );

      // 4. Audit & Outbox events inside the active business transaction
      const txScope = { ...context, ...tx };
      if (typeof writeAudit === 'function' && context.actorId) {
        await writeAudit(
          {
            eventType: 'COMPOSITE_MATERIAL_PREPARED',
            category: 'BUSINESS',
            module: 'inventory',
            action: 'COMPOSITE_MATERIAL_PREPARED',
            actor: { type: context.actorType ?? 'EMPLOYEE', id: context.actorId },
            entity: { type: 'RawMaterial', id: compositeMaterial._id },
            result: 'SUCCESS',
            severity: 'INFO',
            metadataSafe: {
              batchId: String(batchResult.batch._id),
              outputQuantitySmall: totalOutputSmall,
              totalCost
            },
            requestId: context.requestId
          },
          txScope
        );
      }

      if (typeof enqueueDomainEvent === 'function') {
        const outboxSequence = await nextSequence(
          `outbox:RawMaterial:${String(compositeMaterial._id)}`,
          txScope
        );
        await enqueueDomainEvent(
          {
            aggregateType: 'RawMaterial',
            aggregateId: String(compositeMaterial._id),
            eventType: 'compositeMaterial.prepared',
            sequence: outboxSequence,
            payload: {
              compositeMaterialId: String(compositeMaterial._id),
              batchId: String(batchResult.batch._id),
              outputQuantitySmall: totalOutputSmall,
              totalCost
            }
          },
          txScope
        );
      }

      return {
        compositeMaterial,
        newBatch: batchResult.batch,
        newMovement: batchResult.movement,
        consumptionMovements,
        totalCost,
        totalOutputSmall
      };
    },
    context,
    context.transactionOptions
  );
}
