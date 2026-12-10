import { setImmediate } from 'node:timers';
import { redactSensitive } from '../observability/redact.js';
import { nextSequence } from '../database/sequence.js';
import { resolvePersistenceContext } from '../database/persistence-context.js';
import { AuditEvent } from './audit-event.model.js';
import { getRequestContext } from '../context/request-context.js';
import { getCorrelationId } from '../observability/correlation-context.js';
import { bufferAuditRecord } from './audit-resilience.js';
import { buildActorSnapshot, sanitizeAuditPayload, validateAuditStructure } from './audit-domain.core.js';
import { auditCircuitBreaker } from './audit-circuit-breaker.js';

export function buildChanges(before = {}, after = {}, allowlist = []) {
  const b = before || {};
  const a = after || {};
  const keys = allowlist.length > 0 ? allowlist : Object.keys({ ...b, ...a });

  return Object.fromEntries(
    keys
      .filter((key) => JSON.stringify(b[key]) !== JSON.stringify(a[key]))
      .map((key) => [key, { before: b[key] ?? null, after: a[key] ?? null }])
  );
}

export function buildEntityContext(entity, snapshot = {}) {
  return { type: entity.type, id: String(entity.id), snapshot: redactSensitive(snapshot) };
}

/**
 * AUD-C08 & AUD-C18: High-Performance O(1) Atomic Audit Ingestion
 * AUD-D03: Non-blocking ingestion for POS checkout path
 * AUD-F06: Immutable Actor Snapshot Ingestion
 * AUD-F19: Session & Device Fingerprinting
 * AUD-F20: Non-blocking zero-throw protection
 * AUD-S13: Distributed Trace Correlation ID Propagation
 */
export async function writeAudit(event, context = {}) {
  context = resolvePersistenceContext(context, { required: context.requireTransaction === true });
  // Transactional audit failures must abort the business transaction, never buffer.
  const nonBlocking = context.nonBlocking === true && context.session == null;

  let safeEventForBuffer = null;

  try {
    validateAuditStructure(event);

    const model = context.auditModel ?? AuditEvent;
    const eventNo = event.eventNo ?? (await nextSequence('auditEvent', context));

    // AUD-F06: Capture immutable actor snapshot
    const actor = buildActorSnapshot(event.actor, context);

    const reqContext = getRequestContext();
    // AUD-S13: Correlation Context Resolution
    const correlationId =
      event.correlationId ??
      reqContext?.correlationId ??
      context.correlationId ??
      getCorrelationId() ??
      null;
    const requestId = event.requestId ?? reqContext?.requestId ?? context.requestId ?? null;

    // AUD-F19: Device & Session Tracking
    const rawDevice = {
      sessionId: event.sessionId ?? reqContext?.sessionId ?? context.sessionId ?? null,
      deviceId: event.deviceId ?? reqContext?.deviceId ?? context.deviceId ?? null,
      fingerprint: event.clientFingerprint ?? reqContext?.fingerprint ?? context.fingerprint ?? null,
      ip: event.ipAddress ?? reqContext?.ip ?? context.ip ?? null
    };
    const activeDevice = Object.fromEntries(Object.entries(rawDevice).filter(([, v]) => Boolean(v)));

    // AUD-F20 & AUD-C18: Safe shallow spreading and PII sanitization
    const metadataBase = event.metadataSafe || {};
    const sanitizedMetadata = sanitizeAuditPayload({
      ...metadataBase,
      ...(Object.keys(activeDevice).length > 0 ? { device: activeDevice } : {})
    });
    const sanitizedChanges = sanitizeAuditPayload(event.changesSafe || null);
    const sanitizedEntity = sanitizeAuditPayload(event.entity || {});

    const safeEvent = {
      ...event,
      actor,
      entity: sanitizedEntity,
      eventNo,
      metadataSafe: sanitizedMetadata,
      changesSafe: sanitizedChanges,
      occurredAt: event.occurredAt || new Date(),
      ...(correlationId ? { correlationId } : {}),
      ...(requestId ? { requestId } : {})
    };

    safeEventForBuffer = safeEvent;

    const breaker = context.circuitBreaker ?? auditCircuitBreaker;
    const writeOp = async () => {
      const [created] = await model.create([safeEvent], { session: context.session || null });
      return created;
    };

    if (nonBlocking) {
      return await breaker.execute(writeOp, (err) => {
        console.warn('[AUDIT_CIRCUIT_FALLBACK]: Diverted to buffer:', err?.message || err);
        bufferAuditRecord(safeEvent);
        return null;
      });
    }

    return await writeOp();
  } catch (error) {
    if (nonBlocking) {
      console.error('[AUDIT_INGESTION_ERROR_NON_BLOCKING]:', error?.message || error);
      if (safeEventForBuffer) {
        bufferAuditRecord(safeEventForBuffer);
      }
      return null;
    }
    throw error;
  }
}

/**
 * AUD-D03: Non-blocking asynchronous ingestion that schedules write on next event tick
 * Ensures zero POS checkout latency overhead.
 */
export function writeAuditNonBlocking(event, context = {}) {
  const resolved = resolvePersistenceContext(context);
  if (resolved.session != null || resolved.protectedMutation) {
    throw new Error('Transactional audit must be awaited via writeAudit');
  }
  const mergedContext = { ...resolved, nonBlocking: true, requireTransaction: false };
  setImmediate(() => {
    writeAudit(event, mergedContext).catch((err) => {
      console.error('[writeAuditNonBlocking_FAILED]:', err.message);
    });
  });
  return true;
}
