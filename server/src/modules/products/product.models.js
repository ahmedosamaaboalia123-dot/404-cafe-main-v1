import mongoose from 'mongoose';
import {
  ADDON_SCOPES,
  ADDON_SCOPE_VALUES,
  DEFAULT_CURRENCY,
  PRODUCT_ARCHETYPES,
  PRODUCT_ARCHETYPE_VALUES,
  PRODUCT_STATUSES,
  PRODUCT_STATUS_VALUES
} from './product.constants.js';

const options = { timestamps: true, versionKey: 'version', optimisticConcurrency: true };
const softDeleteFields = {
  isDeleted: { type: Boolean, default: false },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: mongoose.Schema.Types.ObjectId, default: null }
};
const zeroMoneyDecimal = () => mongoose.Types.Decimal128.fromString('0.00');
const zeroQtyDecimal = () => mongoose.Types.Decimal128.fromString('0');

const oneQtyDecimal = () => mongoose.Types.Decimal128.fromString('1');

const categorySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    normalizedName: { type: String, required: true },
    description: String,
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    operationRequestId: { type: String, trim: true, default: null },
    createdBy: mongoose.Schema.Types.ObjectId,
    updatedBy: mongoose.Schema.Types.ObjectId,
    ...softDeleteFields
  },
  options
);
categorySchema.index({ isActive: 1, sortOrder: 1, _id: 1 });
// PRD-D13: Partial unique index on normalizedName excluding soft-deleted categories
categorySchema.index(
  { normalizedName: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
// PRD-D09: Idempotency sparse index
categorySchema.index(
  { operationRequestId: 1 },
  { sparse: true, partialFilterExpression: { operationRequestId: { $type: 'string' } } }
);

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    normalizedName: { type: String, required: true },
    description: String,
    archetype: {
      type: String,
      enum: PRODUCT_ARCHETYPE_VALUES,
      default: PRODUCT_ARCHETYPES.VARIANT_MATRIX
    },
    sku: { type: String, trim: true, default: null },
    barcode: { type: String, trim: true, default: null },
    // PRD-F24: Direct link to packaged raw material for RETAIL products without dummy BOM recipe
    linkedMaterialId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'RawMaterial',
      default: null
    },
    retailQuantitySmall: {
      type: mongoose.Schema.Types.Decimal128,
      default: oneQtyDecimal
    },
    imageId: mongoose.Schema.Types.ObjectId,
    // Mirror of the image's secure_url kept with the product for cheap reads.
    // imageId stays the canonical reference; the public_id lives on the asset.
    imageUrl: { type: String, default: null },
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductCategory', required: true },
    isVisibleInMenu: { type: Boolean, default: true },
    // PRP-F10 & PRD-F13: 86'd / Temporary Out-of-Stock toggle without archiving the product
    isTemporarilyUnavailable: { type: Boolean, default: false },
    unavailableReason: { type: String, default: null },
    unavailableSince: { type: Date, default: null },
    unavailableBy: { type: mongoose.Schema.Types.ObjectId, default: null },
    status: {
      type: String,
      enum: PRODUCT_STATUS_VALUES,
      default: PRODUCT_STATUSES.ACTIVE
    },
    catalogVersion: { type: Number, default: 1 },
    operationRequestId: { type: String, trim: true, default: null },
    createdBy: mongoose.Schema.Types.ObjectId,
    updatedBy: mongoose.Schema.Types.ObjectId,
    ...softDeleteFields
  },
  options
);
// PRD-D01: Covered compound indexes to prevent MongoDB In-Memory Sort Spill (>32MB) on getCatalog
productSchema.index({ categoryId: 1, status: 1, isVisibleInMenu: 1, isDeleted: 1, name: 1, _id: 1 });
productSchema.index({ status: 1, isVisibleInMenu: 1, isDeleted: 1, name: 1, _id: 1 });
// PRD-D04: Partial unique compound index preventing duplicate product names within the same category
productSchema.index(
  { categoryId: 1, normalizedName: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
productSchema.index({ normalizedName: 1, _id: 1 });
// PRD-D09: Idempotency sparse index
productSchema.index(
  { operationRequestId: 1 },
  { sparse: true, partialFilterExpression: { operationRequestId: { $type: 'string' } } }
);
// PRD-D18: Chronological indexes for product scheduling and ordering
productSchema.index({ status: 1, isDeleted: 1, createdAt: -1 });
productSchema.index({ categoryId: 1, status: 1, isDeleted: 1, createdAt: -1 });
productSchema.index(
  { barcode: 1 },
  { sparse: true, partialFilterExpression: { isDeleted: false } }
);
productSchema.index(
  { sku: 1 },
  { sparse: true, partialFilterExpression: { isDeleted: false } }
);

const typeSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    name: { type: String, required: true },
    normalizedName: { type: String, required: true },
    allowedMaterialIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'RawMaterial' }],
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    operationRequestId: { type: String, trim: true, default: null },
    ...softDeleteFields
  },
  options
);
typeSchema.index(
  { productId: 1, normalizedName: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
typeSchema.index({ productId: 1, isActive: 1, sortOrder: 1 });
// PRD-D09: Idempotency sparse index
typeSchema.index(
  { operationRequestId: 1 },
  { sparse: true, partialFilterExpression: { operationRequestId: { $type: 'string' } } }
);

const sizeSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    typeId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductType', default: null },
    name: { type: String, required: true },
    normalizedName: { type: String, required: true },
    sku: { type: String, trim: true, default: null },
    barcode: { type: String, trim: true, default: null },
    // PRD-F24: Optional direct packaged material link at size level
    linkedMaterialId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'RawMaterial',
      default: null
    },
    retailQuantitySmall: {
      type: mongoose.Schema.Types.Decimal128,
      default: oneQtyDecimal
    },
    sellingPrice: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: zeroMoneyDecimal
    },
    currency: { type: String, default: DEFAULT_CURRENCY },
    isTemporarilyUnavailable: { type: Boolean, default: false },
    unavailableReason: { type: String, default: null },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    operationRequestId: { type: String, trim: true, default: null },
    ...softDeleteFields
  },
  options
);
// PRD-D03: Partial unique index scoped by productId + typeId + normalizedName so optional typeId (null) never collides across products
sizeSchema.index(
  { productId: 1, typeId: 1, normalizedName: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
sizeSchema.index({ productId: 1, typeId: 1, isActive: 1, sortOrder: 1 });
// PRD-D08: Covered compound sorting index for catalog queries preventing memory spill
sizeSchema.index({ productId: 1, typeId: 1, isActive: 1, isDeleted: 1, sortOrder: 1, _id: 1 });
sizeSchema.index({ productId: 1, isActive: 1, isDeleted: 1, sortOrder: 1, _id: 1 });
// PRD-D09: Idempotency sparse index
sizeSchema.index(
  { operationRequestId: 1 },
  { sparse: true, partialFilterExpression: { operationRequestId: { $type: 'string' } } }
);
// PRD-D18: Chronological index
sizeSchema.index({ productId: 1, isDeleted: 1, createdAt: -1 });
// PRD-D07: Sparse + partial indexes on barcode and sku
sizeSchema.index(
  { barcode: 1 },
  { sparse: true, partialFilterExpression: { isDeleted: false } }
);
sizeSchema.index(
  { sku: 1 },
  { sparse: true, partialFilterExpression: { isDeleted: false } }
);

const ingredientSchema = new mongoose.Schema(
  {
    materialId: { type: mongoose.Schema.Types.ObjectId, ref: 'RawMaterial', required: true },
    quantitySmall: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: zeroQtyDecimal
    },
    // PRD-D05: Strict Decimal128 lossPercent alongside prepLossPercent
    lossPercent: {
      type: mongoose.Schema.Types.Decimal128,
      default: zeroQtyDecimal
    },
    prepLossPercent: { type: Number, default: 0, min: 0, max: 100 },
    smallUnitId: { type: mongoose.Schema.Types.ObjectId, required: true },
    materialNameSnapshot: { type: String, required: true },
    unitNameSnapshot: { type: String, required: true }
  },
  { _id: false }
);

const recipeRevisionSchema = new mongoose.Schema(
  {
    revisionNumber: { type: Number, required: true },
    ingredients: { type: [ingredientSchema], required: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
    changedAt: { type: Date, default: Date.now },
    reason: { type: String, default: null }
  },
  { _id: false }
);

const recipeSchema = new mongoose.Schema(
  {
    productSizeId: { type: mongoose.Schema.Types.ObjectId, required: true },
    ingredients: { type: [ingredientSchema], required: true },
    // PRD-S13: Immutable BOM revision history / audit trail
    revisionHistory: { type: [recipeRevisionSchema], default: [] },
    updatedBy: mongoose.Schema.Types.ObjectId,
    ...softDeleteFields
  },
  options
);
// PRD-D02: Cascading soft delete schema + partial unique index for recipe
recipeSchema.index(
  { productSizeId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
recipeSchema.index({ 'ingredients.materialId': 1 });

const addonSchema = new mongoose.Schema(
  {
    scope: {
      type: String,
      enum: ADDON_SCOPE_VALUES,
      default: ADDON_SCOPES.PRODUCT
    },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductCategory', default: null },
    name: { type: String, required: true },
    normalizedName: { type: String, required: true },
    sellingPrice: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
      default: zeroMoneyDecimal
    },
    currency: { type: String, default: DEFAULT_CURRENCY },
    notes: String,
    // PRD-F01 (XMOD-08): Raw material BOM ingredients for addons (extra shot, milk alternative, syrup)
    ingredients: { type: [ingredientSchema], default: [] },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    operationRequestId: { type: String, trim: true, default: null },
    ...softDeleteFields
  },
  options
);
// PRD-D06: Partial unique index per addon scope excluding soft-deleted records
addonSchema.index(
  { scope: 1, productId: 1, categoryId: 1, normalizedName: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
addonSchema.index({ productId: 1, isActive: 1, sortOrder: 1 });
addonSchema.index({ scope: 1, categoryId: 1, isActive: 1, sortOrder: 1 });
// PRD-D09: Idempotency sparse index
addonSchema.index(
  { operationRequestId: 1 },
  { sparse: true, partialFilterExpression: { operationRequestId: { $type: 'string' } } }
);
// PRD-D18: Chronological index
addonSchema.index({ scope: 1, isDeleted: 1, createdAt: -1 });
addonSchema.index({ 'ingredients.materialId': 1 });

export const ProductCategory =
  mongoose.models.ProductCategory ?? mongoose.model('ProductCategory', categorySchema);
export const Product = mongoose.models.Product ?? mongoose.model('Product', productSchema);
export const ProductType = mongoose.models.ProductType ?? mongoose.model('ProductType', typeSchema);
export const ProductSize = mongoose.models.ProductSize ?? mongoose.model('ProductSize', sizeSchema);
export const ProductRecipe =
  mongoose.models.ProductRecipe ?? mongoose.model('ProductRecipe', recipeSchema);
export const ProductAddon =
  mongoose.models.ProductAddon ?? mongoose.model('ProductAddon', addonSchema);
