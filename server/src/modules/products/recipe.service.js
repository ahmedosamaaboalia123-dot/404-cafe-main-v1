import { add, multiply, toApiString, toDecimal128 } from '../../platform/database/decimal.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { ApiError } from '../../platform/http/api-error.js';
import { MeasurementUnit, RawMaterial } from '../inventory/inventory.models.js';
import { lockMaterialSupplierAndUnits } from '../inventory/inventory.public-service.js';
import { bumpMaterializedCatalogEpoch } from './catalog.queries.js';
import { calculateExpectedProductCost } from './product-cost.service.js';
import {
  Product,
  ProductAddon,
  ProductRecipe,
  ProductSize,
  ProductType
} from './product.models.js';

const defaults = {
  MeasurementUnit,
  Product,
  ProductAddon,
  ProductRecipe,
  ProductSize,
  ProductType,
  RawMaterial
};

const resolveLossValue = (item = {}) => {
  if (item.lossPercent !== undefined && item.lossPercent !== null) {
    return toApiString(item.lossPercent);
  }
  if (item.prepLossPercent !== undefined && item.prepLossPercent !== null) {
    return String(Number(item.prepLossPercent));
  }
  return '0';
};

export async function validateRecipeIngredients(ingredients = [], context = {}) {
  const models = context.productModels ?? context.inventoryModels ?? defaults;
  const safeIngredients = Array.isArray(ingredients) ? ingredients : [];
  const ids = safeIngredients.map((item) => String(item.materialId));
  if (new Set(ids).size !== ids.length)
    throw new ApiError({
      code: 'DUPLICATE_RECIPE_MATERIAL',
      status: 422,
      messageAr: 'المادة الخام مكررة في الوصفة'
    });
  const materials = context.inventoryPort?.findMaterialsByIds
    ? await context.inventoryPort.findMaterialsByIds(ids, context)
    : await models.RawMaterial.find({ _id: { $in: ids } }).session(context.session);
  if ((materials ?? []).length !== ids.length)
    throw new ApiError({
      code: 'INVALID_RECIPE_MATERIAL',
      status: 422,
      messageAr: 'إحدى مواد الوصفة غير موجودة أو متوقفة'
    });
  const unitIds = materials.map((item) => item.smallUnitId);
  const units = context.inventoryPort?.findUnitsByIds
    ? await context.inventoryPort.findUnitsByIds(unitIds, context)
    : await models.MeasurementUnit.find({ _id: { $in: unitIds } }).session(context.session);
  const unitMap = new Map((units ?? []).map((item) => [String(item._id), item]));
  return safeIngredients.map((ingredient) => {
    const material = materials.find((item) => String(item._id) === String(ingredient.materialId));
    if (material.deletedAt || material.isArchived === true || material.status === 'ARCHIVED') {
      throw new ApiError({
        code: 'MATERIAL_ARCHIVED',
        status: 409,
        messageAr: `لا يمكن استخدام المادة الخام المؤرشفة (${material.name}) داخل الوصفة`
      });
    }
    const unit = unitMap.get(String(material.smallUnitId));
    if (!unit)
      throw new ApiError({
        code: 'MATERIAL_SMALL_UNIT_MISSING',
        status: 409,
        messageAr: 'وحدة المادة الصغيرة غير موجودة'
      });

    // PRD-S19: Architectural verification of recipe small unit vs purchase unit & conversion factor
    const convFactor =
      ingredient.unitConversionFactor ?? ingredient.conversionFactor ?? material.conversionFactor;
    if (convFactor !== undefined && convFactor !== null) {
      const convNum = Number(toApiString(convFactor));
      if (!Number.isFinite(convNum) || convNum <= 0) {
        throw new ApiError({
          code: 'INVALID_RECIPE_UNIT_CONVERSION',
          status: 422,
          messageAr: 'معامل التحويل بين وحدة الشراء ووحدة الوصفة غير صالح في بطاقة المادة الخام'
        });
      }
    }
    const ingredientUnitId = ingredient.unitId ?? ingredient.smallUnitId;
    if (
      ingredientUnitId &&
      material.smallUnitId &&
      String(ingredientUnitId) !== String(material.smallUnitId)
    ) {
      throw new ApiError({
        code: 'INCOMPATIBLE_UNIT_CONVERSION',
        status: 422,
        messageAr: 'وحدة قياس المكون غير متوافقة مع بطاقة المادة الخام ولا يمكن التحويل بينهما'
      });
    }

    const lossStr = resolveLossValue(ingredient);
    return {
      material,
      ingredient: {
        materialId: material._id,
        quantitySmall: toDecimal128(ingredient.quantitySmall),
        // PRD-D05: Store strict Decimal128 lossPercent and numeric prepLossPercent
        lossPercent: toDecimal128(lossStr),
        prepLossPercent: Number(lossStr),
        smallUnitId: material.smallUnitId,
        materialNameSnapshot: material.name,
        unitNameSnapshot: unit.nameAr
      }
    };
  });
}

/**
 * PRD-D15 & PRD-S12: Decoupled Recipe-Inventory Lock Port.
 * Supports asynchronous Outbox / event port notification without cross-boundary write lock contention,
 * while remaining compatible with direct lockMaterialSupplierAndUnits when configured.
 */
export async function notifyRecipeMaterialsUsed(materialIds = [], context = {}) {
  const uniqueIds = [...new Set(materialIds.filter(Boolean))];
  if (!uniqueIds.length) return { decoupled: true, lockedCount: 0 };

  const models = context.productModels ?? defaults;
  if (typeof context.inventoryPort?.onRecipeMaterialsUsed === 'function') {
    await context.inventoryPort.onRecipeMaterialsUsed(uniqueIds, 'RECIPE_USE', context);
    return { decoupled: true, lockedCount: uniqueIds.length };
  }

  if (context.decoupleInventoryLock === true) {
    const outboxEmit = context.outboxPort?.enqueue ?? context.outboxPort?.publish;
    if (typeof outboxEmit === 'function') {
      await outboxEmit(
        {
          eventName: 'products.recipe.materials_locked',
          module: 'PRODUCTS',
          payload: {
            materialIds: uniqueIds.map(String),
            reason: 'RECIPE_USE'
          },
          actorId: context.actorId ?? null,
          occurredAt: new Date()
        },
        context
      );
    }
    return { decoupled: true, lockedCount: uniqueIds.length };
  }

  const lockFn = context.inventoryPort?.lockMaterialSupplierAndUnits ?? lockMaterialSupplierAndUnits;
  if (
    typeof context.inventoryPort?.lockMaterialSupplierAndUnits === 'function' ||
    typeof models.RawMaterial?.updateMany === 'function'
  ) {
    await lockFn(uniqueIds, 'RECIPE_USE', {
      ...context,
      inventoryModels: { RawMaterial: models.RawMaterial }
    });
  }
  return { decoupled: false, lockedCount: uniqueIds.length };
}

export async function replaceSizeRecipe(sizeId, input = {}, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const sizeQuery = models.ProductSize?.findById?.(sizeId);
      const size =
        typeof sizeQuery?.session === 'function'
          ? await sizeQuery.session(tx.session)
          : await sizeQuery;
      if (!size || size.isDeleted)
        throw new ApiError({ code: 'SIZE_NOT_FOUND', status: 404, messageAr: 'الحجم غير موجود' });

      // PRD-D14: Null-safe lookup when size has no typeId or ProductType model is omitted
      let type = null;
      if (size.typeId && typeof models.ProductType?.findById === 'function') {
        const typeQuery = models.ProductType.findById(size.typeId);
        type =
          typeof typeQuery?.session === 'function'
            ? await typeQuery.session(tx.session)
            : await typeQuery;
      }

      const validated = await validateRecipeIngredients(input.ingredients ?? [], {
        ...context,
        ...tx,
        productModels: models
      });
      const allowedIds = Array.isArray(type?.allowedMaterialIds)
        ? type.allowedMaterialIds.filter(Boolean).map(String)
        : [];
      if (
        allowedIds.length > 0 &&
        validated.some(({ material }) => !allowedIds.includes(String(material._id)))
      )
        throw new ApiError({
          code: 'MATERIAL_NOT_ALLOWED_FOR_TYPE',
          status: 422,
          messageAr: 'مادة الوصفة غير مسموحة لهذا النوع'
        });

      const recipeQuery = models.ProductRecipe.findOne({
        productSizeId: sizeId,
        isDeleted: { $ne: true }
      });
      let recipe =
        typeof recipeQuery?.session === 'function'
          ? await recipeQuery.session(tx.session)
          : await recipeQuery;

      if (recipe && input.expectedVersion !== undefined && recipe.version !== input.expectedVersion)
        throw new ApiError({
          code: 'RECIPE_VERSION_CONFLICT',
          status: 409,
          messageAr: 'الوصفة تم تعديلها'
        });

      const previousIngredients = (recipe?.ingredients ?? []).map((i) => ({
        materialId: String(i.materialId),
        quantitySmall: toApiString(i.quantitySmall),
        lossPercent: resolveLossValue(i)
      }));
      const nextIngredients = validated.map((v) => v.ingredient);
      const nextRevisionNumber = Number(recipe?.version ?? 0) + 1;
      const revisionEntry = {
        revisionNumber: nextRevisionNumber,
        ingredients: nextIngredients,
        changedBy: context.actorId ?? null,
        changedAt: new Date(),
        reason: input.reason ?? null
      };

      if (!recipe) {
        [recipe] = await models.ProductRecipe.create(
          [
            {
              productSizeId: sizeId,
              ingredients: nextIngredients,
              revisionHistory: [revisionEntry],
              updatedBy: context.actorId
            }
          ],
          { session: tx.session }
        );
      } else {
        recipe.ingredients = nextIngredients;
        recipe.revisionHistory = [...(recipe.revisionHistory ?? []), revisionEntry];
        recipe.updatedBy = context.actorId;
        await recipe.save({ session: tx.session });
      }

      // PRD-D15 & PRD-S12: Notify inventory port or decoupled outbox
      await notifyRecipeMaterialsUsed(
        validated.map((v) => v.material._id),
        { ...context, ...tx, productModels: models }
      );

      // PRD-S13: Record forensic BOM audit trail
      const auditFn = context.auditPort?.record ?? context.writeAudit;
      if (typeof auditFn === 'function') {
        await auditFn(
          {
            module: 'PRODUCTS',
            action: 'PRODUCT_RECIPE_REPLACED',
            entityType: 'ProductRecipe',
            entityId: String(recipe._id),
            actorId: context.actorId ?? null,
            before: { ingredients: previousIngredients },
            after: {
              revisionNumber: nextRevisionNumber,
              reason: input.reason ?? null,
              ingredients: nextIngredients.map((i) => ({
                materialId: String(i.materialId),
                quantitySmall: toApiString(i.quantitySmall),
                lossPercent: resolveLossValue(i)
              }))
            },
            occurredAt: new Date()
          },
          { ...context, ...tx }
        );
      } else if (!context.productModels || context.auditModel) {
        await writeAudit(
          {
            eventType: 'PRODUCT_RECIPE_REPLACED',
            category: 'OPERATIONAL',
            module: 'products',
            action: 'UPDATED',
            actor: { type: context.actorType ?? 'EMPLOYEE', id: context.actorId },
            entity: { type: 'ProductRecipe', id: recipe._id },
            result: 'SUCCESS',
            severity: 'INFO',
            metadataSafe: {
              productSizeId: String(sizeId),
              revisionNumber: nextRevisionNumber,
              ingredientsCount: nextIngredients.length,
              reason: input.reason ?? null
            },
            requestId: context.requestId
          },
          { ...context, ...tx }
        );
      }

      const outboxEmit = context.outboxPort?.enqueue ?? context.outboxPort?.publish;
      if (typeof outboxEmit === 'function') {
        await outboxEmit(
          {
            eventName: 'products.recipe.replaced',
            module: 'PRODUCTS',
            payload: {
              productSizeId: String(sizeId),
              recipeId: String(recipe._id),
              revisionNumber: nextRevisionNumber,
              materialIds: validated.map((v) => String(v.material._id)),
              version: recipe.version ?? 0
            },
            actorId: context.actorId ?? null,
            occurredAt: new Date()
          },
          { ...context, ...tx }
        );
      } else if (!context.productModels || context.outboxModel) {
        const outboxSeq = await nextSequence(`outbox:ProductRecipe:${recipe._id}`, { ...context, ...tx });
        await enqueueDomainEvent(
          {
            aggregateType: 'ProductRecipe',
            aggregateId: String(recipe._id),
            eventType: 'products.recipe.replaced',
            payload: {
              productSizeId: String(sizeId),
              recipeId: String(recipe._id),
              revisionNumber: nextRevisionNumber
            },
            sequence: outboxSeq
          },
          { ...context, ...tx }
        );
      }
      if (size?.productId && typeof models.Product?.updateOne === 'function') {
        await models.Product.updateOne(
          { _id: size.productId },
          { $inc: { catalogVersion: 1 } },
          { session: tx.session }
        );
      }
      bumpMaterializedCatalogEpoch();

      return recipe;
    },
    context,
    context.transactionOptions
  );
}

/**
 * PRD-C20: Encapsulates recipe replacement together with cost calculation in service layer.
 */
export async function replaceRecipeWithCost(sizeId, input = {}, context = {}) {
  const recipe = await replaceSizeRecipe(sizeId, input, context);
  let costPreview = null;
  if (typeof calculateExpectedProductCost === 'function') {
    try {
      costPreview = await calculateExpectedProductCost(sizeId, [], context);
    } catch {
      costPreview = null;
    }
  }
  return { recipe, costPreview };
}

/**
 * PRD-S13: Retrieve immutable BOM revision history for a size recipe.
 */
export async function getRecipeRevisionHistory(sizeId, context = {}) {
  const models = context.productModels ?? defaults;
  const query = models.ProductRecipe.findOne({ productSizeId: sizeId, isDeleted: { $ne: true } });
  const recipe = typeof query?.lean === 'function' ? await query.lean() : await query;
  if (!recipe) {
    return {
      productSizeId: String(sizeId),
      recipeId: null,
      currentVersion: 0,
      revisions: []
    };
  }
  const revisions = (recipe.revisionHistory ?? []).map((rev) => ({
    revisionNumber: Number(rev.revisionNumber ?? 1),
    changedBy: rev.changedBy ? String(rev.changedBy) : null,
    changedAt: rev.changedAt ?? null,
    reason: rev.reason ?? null,
    ingredients: (rev.ingredients ?? []).map((i) => ({
      materialId: String(i.materialId),
      quantitySmall: toApiString(i.quantitySmall),
      lossPercent: resolveLossValue(i),
      prepLossPercent: Number(resolveLossValue(i)),
      smallUnitId: String(i.smallUnitId),
      materialName: i.materialNameSnapshot,
      unitName: i.unitNameSnapshot
    }))
  }));
  return {
    productSizeId: String(sizeId),
    recipeId: String(recipe._id),
    currentVersion: recipe.version ?? 0,
    revisions
  };
}

/**
 * PRD-S14: Build Reverse BOM Dependency Graph mapping raw materials to affected sizes, products, and addons.
 */
export async function buildReverseBomDependencyGraph(materialIds = [], context = {}) {
  const models = context.productModels ?? defaults;
  const uniqueMaterialIds = [...new Set(materialIds.map(String).filter(Boolean))];
  if (!uniqueMaterialIds.length) {
    return { nodes: [], affectedSizeIds: [], affectedProductIds: [], affectedAddonIds: [], fullyDepletedProductIds: [] };
  }

  const [recipes, addons, retailSizes, retailProducts] = await Promise.all([
    typeof models.ProductRecipe?.find === 'function'
      ? models.ProductRecipe.find({
          'ingredients.materialId': { $in: uniqueMaterialIds },
          isDeleted: { $ne: true }
        }).lean()
      : [],
    typeof models.ProductAddon?.find === 'function'
      ? models.ProductAddon.find({
          'ingredients.materialId': { $in: uniqueMaterialIds },
          isDeleted: { $ne: true }
        }).lean()
      : [],
    typeof models.ProductSize?.find === 'function'
      ? models.ProductSize.find({
          linkedMaterialId: { $in: uniqueMaterialIds },
          isDeleted: { $ne: true }
        }).lean()
      : [],
    typeof models.Product?.find === 'function'
      ? models.Product.find({
          linkedMaterialId: { $in: uniqueMaterialIds },
          isDeleted: { $ne: true }
        }).lean()
      : []
  ]);

  const recipeSizeIds = [
    ...new Set([
      ...(recipes ?? []).map((r) => String(r.productSizeId)),
      ...(retailSizes ?? []).map((s) => String(s._id))
    ])
  ];

  const affectedSizes =
    recipeSizeIds.length && typeof models.ProductSize?.find === 'function'
      ? (
          await models.ProductSize.find({
            _id: { $in: recipeSizeIds },
            isDeleted: { $ne: true }
          }).lean()
        ).filter((s) => !s.isDeleted)
      : [];

  const affectedProductIds = [
    ...new Set([
      ...affectedSizes.map((s) => String(s.productId)),
      ...(retailProducts ?? []).map((p) => String(p._id))
    ])
  ];

  // Determine which products have ALL of their active sizes affected
  const allProductSizes =
    affectedProductIds.length && typeof models.ProductSize?.find === 'function'
      ? (
          await models.ProductSize.find({
            productId: { $in: affectedProductIds },
            isActive: true,
            isDeleted: { $ne: true }
          }).lean()
        ).filter((s) => !s.isDeleted && s.isActive !== false)
      : affectedSizes;

  const affectedSizeIdSet = new Set(affectedSizes.map((s) => String(s._id)));
  const retailProductIdSet = new Set((retailProducts ?? []).map((p) => String(p._id)));

  const sizesByProduct = new Map();
  for (const s of allProductSizes) {
    const pid = String(s.productId);
    const list = sizesByProduct.get(pid) ?? [];
    list.push(s);
    sizesByProduct.set(pid, list);
  }

  const fullyDepletedProductIds = affectedProductIds.filter((pid) => {
    if (retailProductIdSet.has(pid)) return true;
    const pSizes = sizesByProduct.get(pid) ?? [];
    return pSizes.length > 0 && pSizes.every((s) => affectedSizeIdSet.has(String(s._id)));
  });

  const sizeToProductMap = new Map(affectedSizes.map((s) => [String(s._id), String(s.productId)]));
  const nodes = uniqueMaterialIds.map((matId) => {
    const matSizeIds = [
      ...new Set([
        ...(recipes ?? [])
          .filter((r) => (r.ingredients ?? []).some((i) => String(i.materialId) === matId))
          .map((r) => String(r.productSizeId)),
        ...(retailSizes ?? [])
          .filter((s) => String(s.linkedMaterialId) === matId)
          .map((s) => String(s._id))
      ])
    ];
    const matProductIds = [
      ...new Set([
        ...matSizeIds.map((sid) => sizeToProductMap.get(sid)).filter(Boolean),
        ...(retailProducts ?? [])
          .filter((p) => String(p.linkedMaterialId) === matId)
          .map((p) => String(p._id))
      ])
    ];
    const matAddonIds = (addons ?? [])
      .filter((a) => (a.ingredients ?? []).some((i) => String(i.materialId) === matId))
      .map((a) => String(a._id));

    return {
      materialId: matId,
      affectedSizeIds: matSizeIds,
      affectedProductIds: matProductIds,
      affectedAddonIds: matAddonIds
    };
  });

  return {
    nodes,
    affectedSizeIds: [...affectedSizeIdSet],
    affectedProductIds,
    affectedAddonIds: (addons ?? []).map((a) => String(a._id)),
    fullyDepletedProductIds
  };
}

/**
 * PRD-S14: Automatically freeze dependent sizes/products/addons or emit depletion alerts when a raw material runs out.
 */
export async function handleMaterialStockDepletion(materialId, options = {}, context = {}) {
  const models = context.productModels ?? defaults;
  const graph = await buildReverseBomDependencyGraph([materialId], context);
  const autoFreeze = options.autoFreeze !== false;

  if (autoFreeze) {
    if (graph.affectedSizeIds.length && typeof models.ProductSize?.updateMany === 'function') {
      await models.ProductSize.updateMany(
        { _id: { $in: graph.affectedSizeIds } },
        { $set: { isActive: false } },
        { session: context.session }
      );
    }
    if (graph.fullyDepletedProductIds.length && typeof models.Product?.updateMany === 'function') {
      await models.Product.updateMany(
        { _id: { $in: graph.fullyDepletedProductIds } },
        { $set: { status: 'INACTIVE' }, $inc: { catalogVersion: 1 } },
        { session: context.session }
      );
    }
    if (graph.affectedAddonIds.length && typeof models.ProductAddon?.updateMany === 'function') {
      await models.ProductAddon.updateMany(
        { _id: { $in: graph.affectedAddonIds } },
        { $set: { isActive: false } },
        { session: context.session }
      );
    }
  }

  const payload = {
    materialId: String(materialId),
    autoFrozen: autoFreeze,
    ...graph
  };
  const outboxEmit = context.outboxPort?.enqueue ?? context.outboxPort?.publish;
  if (typeof outboxEmit === 'function') {
    await outboxEmit(
      {
        eventName: 'products.material.depleted',
        module: 'PRODUCTS',
        payload,
        actorId: context.actorId ?? null,
        occurredAt: new Date()
      },
      context
    );
  }
  const realtimeEmit = context.realtime?.emit ?? context.io?.emit;
  if (typeof realtimeEmit === 'function') {
    realtimeEmit.call(context.realtime ?? context.io, 'products.material.depleted', payload);
  }
  return payload;
}

/**
 * PRD-F22: Flexible emergency raw material substitution during shift when primary material is depleted.
 */
export async function swapEmergencyRecipeMaterial(input = {}, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.productModels ?? defaults;
      const fromId = String(input.fromMaterialId ?? '');
      const toId = String(input.toMaterialId ?? '');
      const conversionRatio = String(input.conversionRatio ?? '1');
      const reason = input.reason ?? 'استبدال طارئ أثناء الوردية';

      if (!fromId || !toId || fromId === toId) {
        throw new ApiError({
          code: 'INVALID_EMERGENCY_SWAP_MATERIALS',
          status: 422,
          messageAr: 'يجب اختيار خامة بديلة صالحة ومختلفة عن الخامة الأصلية'
        });
      }

      const [validatedTarget] = await validateRecipeIngredients(
        [{ materialId: toId, quantitySmall: '1' }],
        { ...context, ...tx, productModels: models }
      );
      const targetMat = validatedTarget.material;
      const targetUnitName = validatedTarget.ingredient.unitNameSnapshot;

      let allowedSizeIds = Array.isArray(input.sizeIds)
        ? input.sizeIds.map(String)
        : null;
      if (!allowedSizeIds && input.productId && typeof models.ProductSize?.find === 'function') {
        const pSizesQuery = models.ProductSize.find({
          productId: input.productId,
          isDeleted: { $ne: true }
        });
        const pSizes =
          typeof pSizesQuery?.session === 'function'
            ? await pSizesQuery.session(tx.session)
            : await pSizesQuery.lean?.() ?? await pSizesQuery;
        allowedSizeIds = (pSizes ?? []).map((s) => String(s._id));
      }

      const recipeQueryFilter = {
        'ingredients.materialId': input.fromMaterialId,
        isDeleted: { $ne: true },
        ...(allowedSizeIds ? { productSizeId: { $in: allowedSizeIds } } : {})
      };
      const rQuery = models.ProductRecipe.find(recipeQueryFilter);
      const matchingRecipes =
        typeof rQuery?.session === 'function'
          ? await rQuery.session(tx.session)
          : await rQuery?.lean?.() ?? await rQuery;

      const affectedSizeIds = [];
      for (const recipe of matchingRecipes ?? []) {
        const mergedIngredients = [];
        for (const ing of recipe.ingredients ?? []) {
          if (String(ing.materialId) === fromId) {
            const scaledQty = toApiString(
              multiply(toApiString(ing.quantitySmall), conversionRatio)
            );
            const existingTarget = mergedIngredients.find(
              (item) => String(item.materialId) === toId
            );
            if (existingTarget) {
              existingTarget.quantitySmall = toDecimal128(
                add(toApiString(existingTarget.quantitySmall), scaledQty)
              );
            } else {
              const lossStr = resolveLossValue(ing);
              mergedIngredients.push({
                materialId: targetMat._id,
                quantitySmall: toDecimal128(scaledQty),
                lossPercent: toDecimal128(lossStr),
                prepLossPercent: Number(lossStr),
                smallUnitId: targetMat.smallUnitId,
                materialNameSnapshot: targetMat.name,
                unitNameSnapshot: targetUnitName
              });
            }
          } else {
            const existingSame = mergedIngredients.find(
              (item) => String(item.materialId) === String(ing.materialId)
            );
            if (existingSame) {
              existingSame.quantitySmall = toDecimal128(
                add(toApiString(existingSame.quantitySmall), toApiString(ing.quantitySmall))
              );
            } else {
              mergedIngredients.push({ ...ing });
            }
          }
        }

        const nextRevisionNumber = Number(recipe.version ?? 0) + 1;
        const revEntry = {
          revisionNumber: nextRevisionNumber,
          ingredients: mergedIngredients,
          changedBy: context.actorId ?? null,
          changedAt: new Date(),
          reason
        };

        recipe.ingredients = mergedIngredients;
        recipe.revisionHistory = [...(recipe.revisionHistory ?? []), revEntry];
        recipe.updatedBy = context.actorId ?? null;
        if (typeof recipe.save === 'function') {
          await recipe.save({ session: tx.session });
        } else if (typeof models.ProductRecipe.updateOne === 'function') {
          await models.ProductRecipe.updateOne(
            { _id: recipe._id },
            {
              $set: {
                ingredients: mergedIngredients,
                revisionHistory: recipe.revisionHistory,
                updatedBy: context.actorId ?? null
              },
              $inc: { version: 1 }
            },
            { session: tx.session }
          );
        }
        affectedSizeIds.push(String(recipe.productSizeId));
      }

      const payload = {
        swappedRecipesCount: affectedSizeIds.length,
        affectedSizeIds,
        fromMaterialId: fromId,
        toMaterialId: toId,
        conversionRatio,
        reason
      };
      const outboxEmit = context.outboxPort?.enqueue ?? context.outboxPort?.publish;
      if (typeof outboxEmit === 'function') {
        await outboxEmit(
          {
            eventName: 'products.recipe.emergency_swapped',
            module: 'PRODUCTS',
            payload,
            actorId: context.actorId ?? null,
            occurredAt: new Date()
          },
          { ...context, ...tx }
        );
      }
      const realtimeEmit = context.realtime?.emit ?? context.io?.emit;
      if (typeof realtimeEmit === 'function') {
        realtimeEmit.call(
          context.realtime ?? context.io,
          'products.recipe.emergency_swapped',
          payload
        );
      }
      return payload;
    },
    context,
    context.transactionOptions
  );
}

export const recipeDto = (r) => ({
  id: String(r._id),
  productSizeId: String(r.productSizeId),
  ingredients: (r.ingredients ?? []).map((i) => {
    const lossStr = resolveLossValue(i);
    return {
      materialId: String(i.materialId),
      quantitySmall: toApiString(i.quantitySmall),
      lossPercent: lossStr,
      prepLossPercent: Number(lossStr),
      smallUnitId: String(i.smallUnitId),
      materialName: i.materialNameSnapshot,
      unitName: i.unitNameSnapshot
    };
  }),
  revisionHistory: (r.revisionHistory ?? []).map((rev) => ({
    revisionNumber: Number(rev.revisionNumber ?? 1),
    changedBy: rev.changedBy ? String(rev.changedBy) : null,
    changedAt: rev.changedAt ?? null,
    reason: rev.reason ?? null,
    ingredientsCount: (rev.ingredients ?? []).length
  })),
  version: r.version ?? 0
});
