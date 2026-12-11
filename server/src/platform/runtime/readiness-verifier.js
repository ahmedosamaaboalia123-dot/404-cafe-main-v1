import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { listPendingMigrations } from '../database/migration-runner.js';

const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_MIGRATIONS_DIR = join(here, '..', '..', 'migrations');

export const CRITICAL_INDEX_SPECS = Object.freeze([
  { collection: 'securityratebuckets', label: 'security_rate_bucket_expiry', key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  {
    collection: 'operationrequests',
    label: 'operation_identity_unique',
    key: { actorId: 1, scope: 1, key: 1 },
    unique: true
  },
  {
    collection: 'operationrequests',
    label: 'operation_shared_open_slot',
    key: { actorId: 1, scope: 1, coordinationSlot: 1 },
    unique: true,
    expectedPartialFilter: { coordinationOpen: true }
  },
  {
    collection: 'operationrequests',
    label: 'operation_terminal_partial_ttl',
    key: { expiresAt: 1 },
    expireAfterSeconds: 0,
    requirePartialFilter: true,
    requireNonPermanentFilter: true
  },
  {
    collection: 'outboxevents',
    label: 'outbox_aggregate_sequence_unique',
    key: { aggregateType: 1, aggregateId: 1, sequence: 1 },
    unique: true
  },
  {
    collection: 'outboxevents',
    label: 'outbox_claim_query',
    key: { status: 1, priority: -1, nextAttemptAt: 1, leaseUntil: 1 }
  },
  {
    collection: 'mediaassets',
    label: 'media_operation_unique',
    key: { operationRequestId: 1 },
    unique: true,
    expectedPartialFilter: { operationRequestId: { $type: 'objectId' } }
  },
  {
    collection: 'jobleases',
    label: 'job_lease_name_unique',
    key: { name: 1 },
    unique: true
  }
]);

function sameKeyPattern(actualKey, expectedKey) {
  const actualEntries = Object.entries(actualKey ?? {});
  const expectedEntries = Object.entries(expectedKey ?? {});
  if (actualEntries.length !== expectedEntries.length) return false;
  return expectedEntries.every(
    ([k, v], idx) => actualEntries[idx]?.[0] === k && actualEntries[idx]?.[1] === v
  );
}

export function verifyCollectionIndexes(collectionName, actualIndexes, specs) {
  const missing = [];
  const incompatible = [];

  // Forbid legacy unconditional createdAt TTL on operationrequests
  if (collectionName === 'operationrequests') {
    const unsafeCreatedAtTtl = actualIndexes.find(
      (idx) =>
        sameKeyPattern(idx.key, { createdAt: 1 }) &&
        idx.expireAfterSeconds !== undefined &&
        !idx.partialFilterExpression
    );
    if (unsafeCreatedAtTtl) {
      incompatible.push({
        collection: collectionName,
        label: 'legacy_unconditional_createdAt_ttl_present',
        indexName: unsafeCreatedAtTtl.name
      });
    }
  }

  // Forbid unsafe TTL on jobleases.leaseUntil that could reset monotonic fencingToken
  if (collectionName === 'jobleases') {
    const unsafeLeaseTtl = actualIndexes.find(
      (idx) =>
        sameKeyPattern(idx.key, { leaseUntil: 1 }) &&
        idx.expireAfterSeconds !== undefined
    );
    if (unsafeLeaseTtl) {
      incompatible.push({
        collection: collectionName,
        label: 'unsafe_job_lease_ttl_present',
        indexName: unsafeLeaseTtl.name
      });
    }
  }

  for (const spec of specs) {
    const match = actualIndexes.find((idx) => sameKeyPattern(idx.key, spec.key));
    if (!match) {
      missing.push({ collection: collectionName, label: spec.label, key: spec.key });
      continue;
    }
    if (spec.unique && !match.unique) {
      incompatible.push({
        collection: collectionName,
        label: spec.label,
        reason: 'EXPECTED_UNIQUE_INDEX'
      });
    }
    if (spec.expireAfterSeconds !== undefined && match.expireAfterSeconds !== spec.expireAfterSeconds) {
      incompatible.push({
        collection: collectionName,
        label: spec.label,
        reason: 'TTL_MISMATCH'
      });
    }
    if (spec.expectedPartialFilter &&
        JSON.stringify(match.partialFilterExpression) !== JSON.stringify(spec.expectedPartialFilter)) {
      incompatible.push({ collection: collectionName, label: spec.label, reason: 'PARTIAL_FILTER_MISMATCH' });
    }
    if (spec.requirePartialFilter && !match.partialFilterExpression) {
      incompatible.push({
        collection: collectionName,
        label: spec.label,
        reason: 'MISSING_PARTIAL_FILTER'
      });
    }
    if (
      spec.requireNonPermanentFilter &&
      match.partialFilterExpression?.permanentDeduplication !== false
    ) {
      incompatible.push({
        collection: collectionName,
        label: spec.label,
        reason: 'MISSING_NON_PERMANENT_DEDUPLICATION_FILTER'
      });
    }
  }

  return { ok: missing.length === 0 && incompatible.length === 0, missing, incompatible };
}

export async function verifyDatabaseReadiness({
  migrationsDir = DEFAULT_MIGRATIONS_DIR,
  db = mongoose.connection?.db,
  migrationContext = {},
  specs = CRITICAL_INDEX_SPECS
} = {}) {
  const migrationStatus = await listPendingMigrations(migrationsDir, migrationContext);
  const migrationsOk = migrationStatus.pending.length === 0;

  const missing = [];
  const incompatible = [];
  const grouped = new Map();
  for (const spec of specs) {
    const list = grouped.get(spec.collection) ?? [];
    list.push(spec);
    grouped.set(spec.collection, list);
  }

  for (const [collectionName, collectionSpecs] of grouped.entries()) {
    let actualIndexes = [];
    try {
      if (db && typeof db.collection === 'function') {
        actualIndexes = await db.collection(collectionName).indexes();
      }
    } catch {
      actualIndexes = [];
    }
    const result = verifyCollectionIndexes(collectionName, actualIndexes, collectionSpecs);
    missing.push(...result.missing);
    incompatible.push(...result.incompatible);
  }

  const indexesOk = missing.length === 0 && incompatible.length === 0;
  return {
    ok: migrationsOk && indexesOk,
    migrations: {
      ok: migrationsOk,
      pending: migrationStatus.pending.map((m) => m.name)
    },
    indexes: {
      ok: indexesOk,
      missing,
      incompatible
    }
  };
}
