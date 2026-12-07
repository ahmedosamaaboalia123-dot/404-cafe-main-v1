export const PRODUCT_STATUSES = Object.freeze({
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE'
});

export const PRODUCT_STATUS_VALUES = Object.freeze(Object.values(PRODUCT_STATUSES));

export const PRODUCT_ARCHETYPES = Object.freeze({
  SIMPLE: 'SIMPLE',
  VARIANT_MATRIX: 'VARIANT_MATRIX',
  RETAIL: 'RETAIL'
});

export const PRODUCT_ARCHETYPE_VALUES = Object.freeze(Object.values(PRODUCT_ARCHETYPES));

export const ADDON_SCOPES = Object.freeze({
  PRODUCT: 'PRODUCT',
  CATEGORY: 'CATEGORY',
  GLOBAL: 'GLOBAL'
});

export const ADDON_SCOPE_VALUES = Object.freeze(Object.values(ADDON_SCOPES));

export const DEFAULT_CURRENCY = 'EGP';
export const DEFAULT_SIMPLE_TYPE_NAME = 'عام';
export const MAX_INGREDIENTS_PER_RECIPE = 100;
export const MAX_ALLOWED_MATERIALS_PER_TYPE = 100;
export const TOP_PUBLIC_SCAN_ORDERS = 2000;
export const DAY_MS = 86_400_000;

/**
 * PRD-C16: Normalizes Eastern Arabic (٠-٩) and Persian (۰-۹) digits and Arabic decimal separators
 * into standard ASCII digits so Zod money/quantity validators never fail with 422 on localized input.
 */
export function normalizeEasternNumerals(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value !== 'string') {
    return value;
  }
  return value
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٫,]/g, '.');
}
