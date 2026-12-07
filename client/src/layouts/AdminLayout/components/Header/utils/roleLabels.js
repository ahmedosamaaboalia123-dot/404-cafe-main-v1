/**
 * Map of standard system role names (case-insensitive) to canonical Arabic labels.
 */
export const ROLE_LABELS_AR = Object.freeze({
  admin: 'مدير النظام',
  administrator: 'مدير النظام',
  manager: 'مدير فرع / صالة',
  cashier: 'كاشير',
  waiter: 'ويتر / صالة',
  barista: 'باريستا',
  kitchen: 'المطبخ / إعداد',
  chef: 'شيف / مطبخ',
  inventory: 'مسؤول المخزن',
  accountant: 'محاسب مالي'
});

/**
 * Derives a clean, localized Arabic display name for any role input.
 * HSB-F16 & HSB-C20: Defensive localization with safe fallbacks.
 *
 * @param {object|string|null|undefined} role
 * @returns {string}
 */
export function getRoleDisplayName(role) {
  if (!role) return 'موظف';

  if (typeof role === 'string') {
    const key = role.trim().toLowerCase();
    return ROLE_LABELS_AR[key] || role.trim() || 'موظف';
  }

  if (typeof role === 'object') {
    if (role.nameAr && typeof role.nameAr === 'string' && role.nameAr.trim()) {
      return role.nameAr.trim();
    }
    if (role.name && typeof role.name === 'string') {
      const key = role.name.trim().toLowerCase();
      return ROLE_LABELS_AR[key] || role.name.trim() || 'موظف';
    }
    if (role.title && typeof role.title === 'string') {
      const key = role.title.trim().toLowerCase();
      return ROLE_LABELS_AR[key] || role.title.trim() || 'موظف';
    }
  }

  return 'موظف';
}
