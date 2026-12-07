import React from 'react';
import { Layers } from 'lucide-react';
import './AuditModuleFilter.css';

export const AUDIT_SYSTEM_MODULES = [
  { value: '', label: 'كل الأقسام والموديولات' },
  { value: 'employees', label: 'الموظفون والصلاحيات والأجهزة' },
  { value: 'auth', label: 'تسجيل الدخول والأمان' },
  { value: 'drawer', label: 'الخزينة والدرج والورديات' },
  { value: 'suppliers', label: 'الموردون والمشتريات' },
  { value: 'inventory', label: 'المخزون والمواد الخام' },
  { value: 'products', label: 'المنتجات وقوائم الأسعار' },
  { value: 'orders', label: 'الطلبات ونقاط البيع' },
  { value: 'tables', label: 'الصالات وخدمات الطاولة' },
  { value: 'attendance', label: 'الحضور والانصراف' },
  { value: 'notifications', label: 'الإشعارات والتنبيهات' },
  { value: 'reports', label: 'التقارير المالية' }
];

/**
 * AUD-F12: Categorical filter for selecting system business module
 */
export default function AuditModuleFilter({ value = '', onChange }) {
  return (
    <div className="audit-module-filter">
      <label className="audit-module-filter__label">القسم / الموديول</label>
      <div className="audit-module-filter__select-wrap">
        <Layers size={15} className="audit-module-filter__icon" aria-hidden="true" />
        <select
          className="audit-module-filter__select"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          {AUDIT_SYSTEM_MODULES.map((mod) => (
            <option key={mod.value} value={mod.value}>
              {mod.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
