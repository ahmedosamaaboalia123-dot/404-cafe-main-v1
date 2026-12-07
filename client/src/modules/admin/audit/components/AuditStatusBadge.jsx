import React from 'react';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ShieldAlert,
  Clock,
  Utensils,
  ShoppingBag,
  Truck,
  Info
} from 'lucide-react';
import './AuditStatusBadge.css';

const STATUS_CONFIGS = {
  // Audit Results
  SUCCESS: { label: 'ناجح', variant: 'success', Icon: CheckCircle2 },
  FAILED: { label: 'فاشل', variant: 'danger', Icon: XCircle },
  DENIED: { label: 'مرفوض', variant: 'danger', Icon: ShieldAlert },
  WARNING: { label: 'تحذير', variant: 'warning', Icon: AlertTriangle },
  CRITICAL: { label: 'حرج', variant: 'critical', Icon: AlertTriangle },

  // Severities
  INFO: { label: 'معلوماتي', variant: 'info', Icon: Info },

  // Order Types
  DINE_IN: { label: 'صالة', variant: 'type-dinein', Icon: Utensils },
  TAKEAWAY: { label: 'تيك أواي', variant: 'type-takeaway', Icon: ShoppingBag },
  DELIVERY: { label: 'توصيل', variant: 'type-delivery', Icon: Truck },

  // Order Lifecycle
  OPEN: { label: 'مفتوح', variant: 'info', Icon: Clock },
  PREPARING: { label: 'قيد التحضير', variant: 'warning', Icon: Clock },
  READY: { label: 'جاهز', variant: 'success', Icon: CheckCircle2 },
  OUT_FOR_DELIVERY: { label: 'في الطريق', variant: 'type-delivery', Icon: Truck },
  COMPLETED: { label: 'مكتمل', variant: 'success', Icon: CheckCircle2 },
  CLOSED: { label: 'مغلق', variant: 'muted', Icon: CheckCircle2 },
  CANCELLED: { label: 'ملغي', variant: 'danger', Icon: XCircle }
};

/**
 * AUD-U08: Unified High-Contrast 0px Sharp Audit Status Badge
 * Conforms to WCAG AAA contrast standards and 404 Café Industrial ERP aesthetics.
 */
export default function AuditStatusBadge({
  status,
  severity,
  result,
  customLabel,
  showIcon = true,
  className = ''
}) {
  const resolvedKey = String(status || result || severity || '').toUpperCase();
  const config = STATUS_CONFIGS[resolvedKey] || {
    label: customLabel || resolvedKey || '—',
    variant: 'neutral',
    Icon: Info
  };

  const displayText = customLabel || config.label;
  const { Icon, variant } = config;

  return (
    <span
      className={`audit-status-badge audit-status-badge--${variant} ${className}`}
      role="status"
    >
      {showIcon && Icon && <Icon className="audit-status-badge__icon" size={12} aria-hidden="true" />}
      <span className="audit-status-badge__text">{displayText}</span>
    </span>
  );
}
