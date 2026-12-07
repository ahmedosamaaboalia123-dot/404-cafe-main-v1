import React from 'react';
import { Download, Loader2, FileSpreadsheet } from 'lucide-react';
import './AuditExportActions.css';

/**
 * AUD-U20: Sovereign Audit CSV Export Action Button
 * Features double-click prevention, active streaming state, and strict RBAC disabling.
 */
export default function AuditExportActions({
  onExport,
  isExporting = false,
  canExport = true,
  disabled = false
}) {
  const isDisabled = disabled || !canExport || isExporting;

  return (
    <div className="audit-export-actions">
      <button
        type="button"
        className="audit-export-btn"
        onClick={onExport}
        disabled={isDisabled}
        title={
          !canExport
            ? 'ليس لديك صلاحية لتصدير سجل الرقابة (audit.export)'
            : 'تصدير كامل السجل تدفقياً بتنسيق CSV متوافق مع Excel (UTF-8 BOM)'
        }
        aria-label="تصدير السجل إلى ملف CSV"
      >
        {isExporting ? (
          <>
            <Loader2 size={13} className="audit-export-spinner" aria-hidden="true" />
            <span>جاري التصدير التدفقي...</span>
          </>
        ) : (
          <>
            <FileSpreadsheet size={13} aria-hidden="true" />
            <span>تصدير CSV</span>
          </>
        )}
      </button>
    </div>
  );
}
