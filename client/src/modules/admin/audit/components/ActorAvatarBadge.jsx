import React from 'react';
import './ActorAvatarBadge.css';

/**
 * Extracts up to 2 initials from a person's name in Arabic or Latin text.
 */
function getActorInitials(name, type) {
  if (type === 'SYSTEM') return 'نظ';
  if (type === 'CUSTOMER') return 'عم';
  if (type === 'ANONYMOUS') return '؟؟';

  if (!name || typeof name !== 'string') return 'م';
  const clean = name.trim();
  if (!clean) return 'م';

  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return clean.slice(0, Math.min(2, clean.length)).toUpperCase();
}

/**
 * Maps role name / actor type to a distinct high-contrast tone.
 */
function getRoleTone(roleName, type) {
  if (type === 'SYSTEM') return 'system';
  if (type === 'CUSTOMER') return 'customer';
  if (type === 'ANONYMOUS') return 'anonymous';

  const role = (roleName || '').toLowerCase();
  if (role.includes('مدير') || role.includes('admin') || role.includes('manager')) return 'admin';
  if (role.includes('مشرف') || role.includes('supervisor')) return 'supervisor';
  if (role.includes('كاشير') || role.includes('cashier')) return 'cashier';
  if (role.includes('باريستا') || role.includes('barista')) return 'barista';
  if (role.includes('مخزن') || role.includes('inventory')) return 'inventory';
  return 'default';
}

/**
 * AUD-U17: Actor Avatar & Role Badge
 * Strict 0px sharp rectangular shape (ADR-08 / Industrial UI).
 * High-contrast WCAG AAA, accessible tooltip, and fallback handlers.
 */
export default function ActorAvatarBadge({ actor, size = 'md', showDetails = true, className = '' }) {
  const actorType = actor?.type || 'EMPLOYEE';
  const actorName = actor?.name || (actorType === 'SYSTEM' ? 'النظام الآلي' : actorType === 'CUSTOMER' ? 'عميل' : 'موظف غير محدد');
  const actorRole = actor?.roleName || (actorType === 'SYSTEM' ? 'نظام' : actorType === 'CUSTOMER' ? 'عميل' : 'موظف');
  const employeeCode = actor?.employeeCode ? `#${actor.employeeCode}` : '';
  const initials = getActorInitials(actor?.name, actorType);
  const tone = getRoleTone(actor?.roleName, actorType);

  const tooltipText = [
    actorName,
    actorRole ? `(${actorRole})` : '',
    employeeCode,
    actor?.id ? `[معرّف: ${actor.id}]` : ''
  ].filter(Boolean).join(' ');

  return (
    <div
      className={`actor-badge-container actor-badge--${size} actor-badge--${tone} ${className}`.trim()}
      title={tooltipText}
      aria-label={`الفاعل: ${tooltipText}`}
    >
      <div className="actor-badge__avatar" aria-hidden="true">
        <span className="actor-badge__initials">{initials}</span>
      </div>

      {showDetails && (
        <div className="actor-badge__meta">
          <div className="actor-badge__name-row">
            <strong className="actor-badge__name">{actorName}</strong>
            {employeeCode && (
              <span className="actor-badge__code tabular-nums" aria-label={`كود الموظف ${employeeCode}`}>
                {employeeCode}
              </span>
            )}
          </div>
          <span className={`actor-badge__role-tag actor-badge__role-tag--${tone}`}>
            {actorRole}
          </span>
        </div>
      )}
    </div>
  );
}
