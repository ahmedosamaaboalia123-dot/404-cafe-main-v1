export const PURCHASE_GROUP_STATUS = Object.freeze({
  DRAFT: 'DRAFT',
  SPLIT: 'SPLIT',
  PARTIALLY_REGISTERED: 'PARTIALLY_REGISTERED',
  REGISTERED: 'REGISTERED'
});

export const PURCHASE_ITEM_STATUS = Object.freeze({
  PENDING: 'PENDING',
  REGISTERED: 'REGISTERED'
});

export const SUPPLIER_INVOICE_STATUS = Object.freeze({
  UNREGISTERED: 'UNREGISTERED',
  PARTIALLY_REGISTERED: 'PARTIALLY_REGISTERED',
  REGISTERED: 'REGISTERED'
});

export const PURCHASE_CURRENCY = 'EGP';

/**
 * PUR-D16: Strict Transaction Options for Purchase Operations
 */
export const PURCHASE_TRANSACTION_OPTIONS = Object.freeze({
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' }
});

/**
 * PUR-S18: Maximum allowed price deviation ratio before flagging recipe cost contagion warning
 */
export const MAX_PRICE_CONTAGION_RATIO = 1.35; // 35% spike above reference price

/**
 * PUR-S11: Strict Purchase State Transitions (FSM)
 */
export const PURCHASE_GROUP_TRANSITIONS = Object.freeze({
  [PURCHASE_GROUP_STATUS.DRAFT]: [PURCHASE_GROUP_STATUS.SPLIT],
  [PURCHASE_GROUP_STATUS.SPLIT]: [
    PURCHASE_GROUP_STATUS.DRAFT, // when updated / reset
    PURCHASE_GROUP_STATUS.PARTIALLY_REGISTERED,
    PURCHASE_GROUP_STATUS.REGISTERED
  ],
  [PURCHASE_GROUP_STATUS.PARTIALLY_REGISTERED]: [PURCHASE_GROUP_STATUS.REGISTERED],
  [PURCHASE_GROUP_STATUS.REGISTERED]: []
});

export function canTransitionGroup(fromStatus, toStatus) {
  if (fromStatus === toStatus) return true;
  const allowed = PURCHASE_GROUP_TRANSITIONS[fromStatus] || [];
  return allowed.includes(toStatus);
}

export const PURCHASE_STATUS_LABELS_AR = Object.freeze({
  DRAFT: 'مسودة',
  SPLIT: 'مقسمة',
  PARTIALLY_REGISTERED: 'مسجلة جزئياً',
  REGISTERED: 'مسجلة ومكتملة',
  UNREGISTERED: 'غير مسجلة',
  PENDING: 'قيد الاستلام'
});
