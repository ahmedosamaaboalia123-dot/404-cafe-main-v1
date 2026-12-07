/**
 * AUD-F08: Sovereign Audit Action & Event Dictionary
 * Standardizes Arabic descriptions, business categories, and default severities
 * across all system activity ledgers.
 */

export const AUDIT_EVENT_DICTIONARY = Object.freeze({
  // Orders & Sales Lifecycle
  ORDER_CREATED: { labelAr: 'إنشاء وفتح طلب جديد', module: 'ORDERS', defaultSeverity: 'INFO' },
  ORDER_ITEMS_ADDED: { labelAr: 'إضافة أصناف للطلب', module: 'ORDERS', defaultSeverity: 'INFO' },
  ORDER_KITCHEN_SENT: { labelAr: 'إرسال الطلب للتحضير بالمطبخ والبار', module: 'ORDERS', defaultSeverity: 'INFO' },
  ORDER_PAID: { labelAr: 'سداد الحساب وإصدار الفاتورة', module: 'ORDERS', defaultSeverity: 'INFO' },
  ORDER_CLOSED: { labelAr: 'إغلاق الطلب وتفريغ الطاولة', module: 'ORDERS', defaultSeverity: 'INFO' },
  ORDER_CANCELLED: { labelAr: 'إلغاء الطلب', module: 'ORDERS', defaultSeverity: 'WARNING' },
  ORDER_ITEM_VOIDED: { labelAr: 'حذف وإلغاء صنف من الطلب', module: 'ORDERS', defaultSeverity: 'WARNING' },
  ORDER_REFUNDED: { labelAr: 'استرجاع مالي لمبلغ الطلب', module: 'ORDERS', defaultSeverity: 'CRITICAL' },
  ORDER_DISCOUNT_APPLIED: { labelAr: 'تطبيق خصم على الفاتورة', module: 'ORDERS', defaultSeverity: 'WARNING' },
  ORDER_SPLIT: { labelAr: 'تقسيم فاتورة الطلب', module: 'ORDERS', defaultSeverity: 'INFO' },

  // Drawer & Cash Shift Operations
  DRAWER_OPENED: { labelAr: 'فتح وردية درج جديدة', module: 'DRAWER', defaultSeverity: 'INFO' },
  DRAWER_CLOSED: { labelAr: 'إغلاق وتصفية وردية الدرج', module: 'DRAWER', defaultSeverity: 'INFO' },
  DRAWER_PAY_IN: { labelAr: 'إيداع نقدي إضافي بالدرج', module: 'DRAWER', defaultSeverity: 'INFO' },
  DRAWER_PAY_OUT: { labelAr: 'سحب ومصروف نقدي من الدرج', module: 'DRAWER', defaultSeverity: 'WARNING' },
  DRAWER_DIFFERENCE: { labelAr: 'تسجيل عجز أو زيادة في النقدية', module: 'DRAWER', defaultSeverity: 'CRITICAL' },

  // Employees & Permissions
  EMPLOYEE_CREATED: { labelAr: 'إضافة موظف جديد للنظام', module: 'EMPLOYEES', defaultSeverity: 'INFO' },
  EMPLOYEE_UPDATED: { labelAr: 'تعديل بيانات وحساب الموظف', module: 'EMPLOYEES', defaultSeverity: 'INFO' },
  EMPLOYEE_ARCHIVED: { labelAr: 'أرشفة وتعطيل حساب موظف', module: 'EMPLOYEES', defaultSeverity: 'WARNING' },
  EMPLOYEE_RESTORED: { labelAr: 'استعادة وتفعيل حساب موظف مؤرشف', module: 'EMPLOYEES', defaultSeverity: 'INFO' },
  ROLE_CREATED: { labelAr: 'إنشاء رتبة وصلاحيات جديدة', module: 'EMPLOYEES', defaultSeverity: 'INFO' },
  ROLE_UPDATED: { labelAr: 'تعديل صلاحيات رتبة وظيفية', module: 'EMPLOYEES', defaultSeverity: 'WARNING' },
  ROLE_DELETED: { labelAr: 'حذف رتبة وظيفية', module: 'EMPLOYEES', defaultSeverity: 'WARNING' },

  // Authentication & Security
  AUTH_SUCCESS: { labelAr: 'تسجيل دخول ناجح إلى النظام', module: 'AUTH', defaultSeverity: 'INFO' },
  AUTH_FAILURE: { labelAr: 'محاولة تسجيل دخول فاشلة', module: 'AUTH', defaultSeverity: 'WARNING' },
  AUTH_LOGOUT: { labelAr: 'تسجيل خروج من النظام', module: 'AUTH', defaultSeverity: 'INFO' },
  AUTH_PASSWORD_RESET: { labelAr: 'إعادة تعيين كلمة المرور', module: 'AUTH', defaultSeverity: 'WARNING' },

  // Inventory & Kitchen
  STOCK_ADJUSTMENT: { labelAr: 'تسوية وتعديل رصيد مخزني', module: 'INVENTORY', defaultSeverity: 'WARNING' },
  PURCHASE_INVOICE_RECORDED: { labelAr: 'تسجيل فاتورة توريد مواد خام', module: 'INVENTORY', defaultSeverity: 'INFO' },

  // General System
  CONFIG_CHANGE: { labelAr: 'تعديل في إعدادات النظام العامة', module: 'SYSTEM', defaultSeverity: 'WARNING' },
  GENERAL_ACTIVITY: { labelAr: 'نشاط تشغيلي عام', module: 'SYSTEM', defaultSeverity: 'INFO' },

  // Tables & Dining Experience (AUD-C19)
  TABLE_SESSION_OPENED: { labelAr: 'فتح جلسة طاولة جديدة', module: 'TABLES', defaultSeverity: 'INFO' },
  TABLE_SESSION_CLOSED: { labelAr: 'إغلاق وإنهاء جلسة طاولة', module: 'TABLES', defaultSeverity: 'INFO' },
  TABLE_SESSION_CANCELLED: { labelAr: 'إلغاء جلسة طاولة', module: 'TABLES', defaultSeverity: 'WARNING' },
  TABLE_TRANSFERRED: { labelAr: 'نقل الطلب لطاولة أخرى', module: 'TABLES', defaultSeverity: 'INFO' },
  TABLE_SERVICE_REQUESTED: { labelAr: 'طلب خدمة على الطاولة', module: 'TABLES', defaultSeverity: 'INFO' },
  TABLE_SERVICE_RESOLVED: { labelAr: 'إتمام وتنفيذ خدمة الطاولة', module: 'TABLES', defaultSeverity: 'INFO' },

  // Kitchen & Preparation (AUD-C19)
  KITCHEN_TICKET_PRINTED: { labelAr: 'طباعة بون وبطاقة تحضير المطبخ', module: 'ORDERS', defaultSeverity: 'INFO' },
  KITCHEN_ORDER_PREPARING: { labelAr: 'بدء تحضير أصناف الطلب', module: 'ORDERS', defaultSeverity: 'INFO' },
  KITCHEN_ORDER_READY: { labelAr: 'اكتمال تجهيز الطلب بالكامل', module: 'ORDERS', defaultSeverity: 'INFO' },

  // Products & Menu (AUD-C19)
  PRODUCT_CREATED: { labelAr: 'إضافة منتج جديد لقائمة المنيو', module: 'INVENTORY', defaultSeverity: 'INFO' },
  PRODUCT_UPDATED: { labelAr: 'تحديث تفاصيل وسعر منتج', module: 'INVENTORY', defaultSeverity: 'INFO' },
  PRODUCT_DELETED: { labelAr: 'حذف منتج من القائمة', module: 'INVENTORY', defaultSeverity: 'WARNING' },

  // Customers & Delivery (AUD-C19)
  CUSTOMER_CREATED: { labelAr: 'إضافة عميل جديد للنظام', module: 'CUSTOMERS', defaultSeverity: 'INFO' },
  CUSTOMER_UPDATED: { labelAr: 'تحديث بيانات ملف العميل', module: 'CUSTOMERS', defaultSeverity: 'INFO' },
  DELIVERY_ASSIGNED: { labelAr: 'إسناد طلب التوصيل لمندوب', module: 'ORDERS', defaultSeverity: 'INFO' },
  DELIVERY_DISPATCHED: { labelAr: 'خروج مندوب التوصيل للعميل', module: 'ORDERS', defaultSeverity: 'INFO' },
  DELIVERY_COMPLETED: { labelAr: 'تأكيد تسليم الطلب للعميل', module: 'ORDERS', defaultSeverity: 'INFO' },

  // Attendance & Timekeeping (AUD-C19)
  ATTENDANCE_CHECKED_IN: { labelAr: 'تسجيل حضور موظف', module: 'EMPLOYEES', defaultSeverity: 'INFO' },
  ATTENDANCE_CHECKED_OUT: { labelAr: 'تسجيل انصراف موظف', module: 'EMPLOYEES', defaultSeverity: 'INFO' },
  ATTENDANCE_CLOSED: { labelAr: 'إغلاق سجل الحضور اليومي', module: 'EMPLOYEES', defaultSeverity: 'INFO' },

  // Export & Administrative Governance (AUD-C19)
  AUDIT_EXPORT_CSV: { labelAr: 'تصدير تدفقي لسجل الأحداث CSV', module: 'SYSTEM', defaultSeverity: 'INFO' },
  REPORT_GENERATED: { labelAr: 'توليد واستخراج تقرير رقابي', module: 'SYSTEM', defaultSeverity: 'INFO' },
  ADMIN_DATA_MUTATED: { labelAr: 'تعديل رقابي تلقائي (Auto-Audit)', module: 'SYSTEM', defaultSeverity: 'WARNING' },

  // Cloud Backup & Disaster Recovery (BCK-06)
  BACKUP_CREATED: { labelAr: 'إنشاء نسخة احتياطية سحابية ناجحة', module: 'BACKUP', defaultSeverity: 'INFO' },
  BACKUP_FAILED: { labelAr: 'تعثر وفشل عملية النسخ الاحتياطي', module: 'BACKUP', defaultSeverity: 'CRITICAL' },
  BACKUP_RESTORED: { labelAr: 'استعادة قاعدة البيانات من نسخة احتياطية', module: 'BACKUP', defaultSeverity: 'CRITICAL' },
  BACKUP_DELETION_BLOCKED: { labelAr: 'حظر محاولة حذف نسخة خاضعة لصمام الـ 168 ساعة', module: 'BACKUP', defaultSeverity: 'WARNING' }
});

// AUD-C19: High-Speed Pre-Indexed Map for Guaranteed O(1) Action Resolution
export const ACTION_LOOKUP_MAP = new Map(Object.entries(AUDIT_EVENT_DICTIONARY));

export const MODULE_LABELS = Object.freeze({
  ORDERS: 'الطلبات والمبيعات',
  DRAWER: 'الخزينة والدرج',
  EMPLOYEES: 'الموظفون والصلاحيات',
  AUTH: 'الأمان والدخول',
  INVENTORY: 'المخزون والتوريدات',
  TABLES: 'الطاولات والصالة',
  CUSTOMERS: 'العملاء والتوصيل',
  SYSTEM: 'إعدادات النظام',
  BACKUP: 'النسخ الاحتياطي والكوارث'
});

export function getEventLabel(eventType, fallbackAction = null) {
  if (!eventType) return fallbackAction || 'نشاط غير مصنف';
  const entry = ACTION_LOOKUP_MAP.get(eventType);
  return entry?.labelAr || fallbackAction || eventType;
}

export function getModuleLabel(moduleName) {
  if (!moduleName) return 'عام';
  return MODULE_LABELS[String(moduleName).toUpperCase()] || moduleName;
}
