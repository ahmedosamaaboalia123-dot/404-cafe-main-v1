import { OperationRequest } from './operation-request.model.js';

/**
 * Read-only diagnostic helper for inspecting stale PROCESSING or UNKNOWN_OUTCOME
 * idempotency operation records. Never deletes or mutates business data.
 */
export async function inspectStaleOperations({
  now = new Date(),
  limit = 100,
  OperationModel = OperationRequest
} = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 500);
  const query = {
    $or: [
      { status: 'UNKNOWN_OUTCOME' },
      { status: 'PROCESSING', leaseUntil: { $lte: now } }
    ]
  };

  const [records, totalCount] = await Promise.all([
    OperationModel.find(query)
      .sort({ updatedAt: 1 })
      .limit(safeLimit)
      .select({
        key: 1,
        method: 1,
        route: 1,
        principalId: 1,
        status: 1,
        leaseOwner: 1,
        leaseUntil: 1,
        fencingToken: 1,
        attemptCount: 1,
        unknownOutcomeAt: 1,
        createdAt: 1,
        updatedAt: 1
      })
      .lean(),
    OperationModel.countDocuments(query)
  ]);

  return {
    inspectedAt: now.toISOString(),
    totalStaleOrUnknown: totalCount,
    returnedCount: records.length,
    records: records.map((record) => ({
      id: String(record._id),
      key: record.key,
      method: record.method,
      route: record.route,
      principalId: record.principalId,
      status: record.status,
      leaseOwner: record.leaseOwner ?? null,
      leaseUntil: record.leaseUntil ?? null,
      fencingToken: record.fencingToken ?? 0,
      attemptCount: record.attemptCount ?? 0,
      unknownOutcomeAt: record.unknownOutcomeAt ?? null,
      createdAt: record.createdAt ?? null,
      updatedAt: record.updatedAt ?? null
    }))
  };
}
