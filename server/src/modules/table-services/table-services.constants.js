// TSV-C07: single source of truth for table service enums.
export const SERVICE_TYPES = Object.freeze([
  'CALL_WAITER',
  'WATER_REQUEST',
  'PARTY_SURPRISE',
  'BILL_REQUEST',
  'REPORT_PROBLEM'
]);

export const OPEN_STATUSES = Object.freeze(['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS']);

// TSV-C15: strict problem categories (no free-form strings).
export const PROBLEM_CATEGORIES = Object.freeze([
  'FOOD_QUALITY',
  'DRINK_QUALITY',
  'CLEANLINESS',
  'SERVICE_DELAY',
  'BILLING',
  'EQUIPMENT',
  'OTHER'
]);
