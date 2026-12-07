import { AuditEvent } from '../../platform/audit/audit-event.model.js';
import { buildPolymorphicAuditQuery } from './audit.queries.js';
import { formatCairoAuditDateTime } from '../../shared/utils/date-time-formatter.js';

export const UTF8_BOM = '\uFEFF';

export const AUDIT_CSV_HEADERS = [
  'رقم الحدث',
  'التاريخ والوقت (بتوقيت القاهرة)',
  'نوع الحدث',
  'القسم',
  'الإجراء',
  'اسم الفاعل',
  'كود الموظف',
  'نوع الكيان',
  'معرف الكيان',
  'النتيجة',
  'مستوى الخطورة',
  'معرف الارتباط (Trace ID)',
  'السبب والملاحظات'
];

export function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatEventToCsvRow(event) {
  const { fullStr } = formatCairoAuditDateTime(event.occurredAt);
  const reasonText =
    event.reason ||
    (typeof event.errorSafe === 'string' ? event.errorSafe : event.errorSafe?.message) ||
    '';

  return [
    event.eventNo ?? '',
    fullStr ?? '',
    event.eventType ?? '',
    event.module ?? '',
    event.action ?? '',
    event.actor?.name ?? '',
    event.actor?.employeeCode ?? '',
    event.entity?.type ?? '',
    event.entity?.id ?? '',
    event.result ?? '',
    event.severity ?? '',
    event.correlationId ?? '',
    reasonText
  ];
}

/**
 * AUD-F15: Direct CSV Export String with UTF-8 BOM
 */
export async function generateAuditCsvString(filters = {}, context = {}) {
  const model = context.auditModel ?? AuditEvent;
  const query = buildPolymorphicAuditQuery(filters);

  const docs = await model
    .find(query)
    .sort({ occurredAt: -1, _id: -1 })
    .lean();

  const lines = [
    AUDIT_CSV_HEADERS.map(escapeCsvCell).join(','),
    ...docs.map((doc) => formatEventToCsvRow(doc).map(escapeCsvCell).join(','))
  ];

  return UTF8_BOM + lines.join('\r\n');
}

/**
 * AUD-F15 & AUD-C20 & AUD-D07: Streaming CSV Export to Response Stream
 * Features Chunked Cursors (batchSize: 500) and Backpressure Drain Management
 * to ensure sub-50MB memory footprint regardless of export row count.
 */
export async function streamAuditCsv(filters = {}, res, context = {}) {
  const model = context.auditModel ?? AuditEvent;
  const query = buildPolymorphicAuditQuery(filters);

  const filename = `audit-ledger-${new Date().toISOString().slice(0, 10)}.csv`;

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  // AUD-F15: Microsoft Excel compatibility prefix
  res.write(UTF8_BOM);
  res.write(AUDIT_CSV_HEADERS.map(escapeCsvCell).join(',') + '\r\n');

  // AUD-D07: Chunked Streaming Cursor with strict batch size of 500
  let queryObj = model
    .find(query)
    .sort({ occurredAt: -1, _id: -1 })
    .lean();

  if (typeof queryObj.batchSize === 'function') {
    queryObj = queryObj.batchSize(500);
  }

  const cursor = typeof queryObj.cursor === 'function'
    ? queryObj.cursor({ batchSize: 500 })
    : queryObj;

  let exportedRows = 0;
  for await (const doc of cursor) {
    const row = formatEventToCsvRow(doc);
    const line = row.map(escapeCsvCell).join(',') + '\r\n';
    exportedRows += 1;

    // AUD-C20: Node.js Stream Backpressure Drain Protection
    const canContinue = res.write(line);
    if (!canContinue && typeof res.once === 'function') {
      await new Promise((resolve) => res.once('drain', resolve));
    }
  }

  res.end();
  return { exportedRows, success: true };
}
