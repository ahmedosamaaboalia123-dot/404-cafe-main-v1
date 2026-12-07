import { sanitizeAuditPayload, buildActorSnapshot } from './audit-domain.core.js';
import { buildChanges } from './audit-writer.js';
import { recordAuditEvent } from '../../modules/audit/audit.service.js';

/**
 * AUD-C13: Fluent Audit Event Builder Pattern
 * Provides a fluid, expressive interface for constructing valid, sanitized audit events
 * across all system modules with minimal boilerplate.
 */
export class AuditEventBuilder {
  constructor() {
    this._module = 'SYSTEM';
    this._eventType = 'GENERAL_ACTIVITY';
    this._action = 'نشاط بالنظام';
    this._actor = null;
    this._entity = { type: 'System', id: 'core' };
    this._result = 'SUCCESS';
    this._severity = 'INFO';
    this._metadata = {};
    this._changes = null;
    this._occurredAt = new Date();
    this._correlationId = null;
    this._requestId = null;
  }

  static create() {
    return new AuditEventBuilder();
  }

  withModule(moduleName) {
    if (moduleName) this._module = String(moduleName).trim().toUpperCase();
    return this;
  }

  withEventType(eventType) {
    if (eventType) this._eventType = String(eventType).trim();
    return this;
  }

  withAction(actionDescription) {
    if (actionDescription) this._action = String(actionDescription).trim();
    return this;
  }

  byActor(actor) {
    if (actor) this._actor = actor;
    return this;
  }

  forEntity(type, id, snapshot = null) {
    this._entity = {
      type: String(type || 'Unknown').trim(),
      id: String(id ?? ''),
      ...(snapshot ? { snapshot: sanitizeAuditPayload(snapshot) } : {})
    };
    return this;
  }

  withResult(result) {
    if (result) this._result = String(result).trim().toUpperCase();
    return this;
  }

  withSeverity(severity) {
    if (severity) this._severity = String(severity).trim().toUpperCase();
    return this;
  }

  withMetadata(metadata) {
    if (metadata && typeof metadata === 'object') {
      this._metadata = { ...this._metadata, ...sanitizeAuditPayload(metadata) };
    }
    return this;
  }

  withChanges(before = {}, after = {}, allowlist = []) {
    if (allowlist.length > 0) {
      this._changes = buildChanges(before, after, allowlist);
    } else {
      this._changes = sanitizeAuditPayload({ before, after });
    }
    return this;
  }

  withCorrelation(correlationId, requestId = null) {
    if (correlationId) this._correlationId = String(correlationId);
    if (requestId) this._requestId = String(requestId);
    return this;
  }

  at(date) {
    if (date) {
      const parsed = new Date(date);
      if (!Number.isNaN(parsed.getTime())) {
        this._occurredAt = parsed;
      }
    }
    return this;
  }

  /**
   * Builds and returns a sanitized plain audit event object.
   */
  build(context = {}) {
    const actorSnapshot = buildActorSnapshot(this._actor || context.actor, context);

    return {
      module: this._module,
      eventType: this._eventType,
      action: this._action,
      actor: actorSnapshot,
      entity: sanitizeAuditPayload(this._entity),
      result: this._result,
      severity: this._severity,
      metadataSafe: sanitizeAuditPayload(this._metadata),
      changesSafe: this._changes ? sanitizeAuditPayload(this._changes) : null,
      occurredAt: this._occurredAt,
      ...(this._correlationId ? { correlationId: this._correlationId } : {}),
      ...(this._requestId ? { requestId: this._requestId } : {})
    };
  }

  /**
   * Builds and directly persists the audit event via the non-blocking sovereign service.
   */
  async save(context = {}) {
    const event = this.build(context);
    return recordAuditEvent(event, context);
  }
}
