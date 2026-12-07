import React from 'react';
import AuditStatusBadge from './AuditStatusBadge';

/**
 * AUD-U05 & AUD-U08: High-Contrast Status Badges (WCAG AAA Compliant)
 * Paired with geometric icons to guarantee non-color dependent accessibility.
 */
export default function AuditSeverityBadge({ severity = 'INFO', result = null }) {
  return <AuditStatusBadge severity={severity} result={result} />;
}
