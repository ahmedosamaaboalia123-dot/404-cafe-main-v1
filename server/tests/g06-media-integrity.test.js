import { describe, expect, it, vi } from 'vitest';
import { processMediaCleanup, MAX_MEDIA_CLEANUP_ATTEMPTS } from '../src/modules/media/media.service.js';

function fixture({ attempts = 0, finish = { acknowledged: true, matchedCount: 1, modifiedCount: 1 }, remoteResult = 'ok', renewal = { matchedCount: 1 } } = {}) {
  const now = new Date('2026-01-01T00:00:00Z');
  const asset = { _id: 'asset', status: 'DELETED', provider: 'CLOUDINARY', publicId: 'products/media', cleanupAttempts: attempts };
  const model = {
    findOneAndUpdate: vi.fn(async (filter, update) => filter.cleanupAttempts?.$gte
      ? (attempts >= MAX_MEDIA_CLEANUP_ATTEMPTS ? { ...asset, ...update.$set } : null)
      : { ...asset, ...update.$set, cleanupFence: 3, cleanupAttempts: attempts + 1 }),
    updateOne: vi.fn(async (_filter, update) => {
      if (update.$set.cleanupLeaseUntil) return renewal;
      if (finish instanceof Error) throw finish;
      return finish;
    })
  };
  const destroy = vi.fn((_id, _opts, callback) => callback(null, { result: remoteResult }));
  return { model, destroy, context: { now, assetId: asset._id, mediaModels: { MediaAsset: model }, cloudinaryPort: { uploader: { destroy } } } };
}

describe('G06 cleanup claim and persistence', () => {
  it.each([{ matchedCount: 0, modifiedCount: 0 }, { matchedCount: 1, modifiedCount: 0 }, { acknowledged: false, matchedCount: 1, modifiedCount: 1 }, new Error('database unavailable')])('never reports a successful cleanup with unconfirmed persistence', async finish => {
    const f = fixture({ finish });
    const result = await processMediaCleanup(f.context);
    expect(result).toMatchObject({ processed: 0, failed: 1 });
    expect(f.destroy).toHaveBeenCalledTimes(1);
    expect(f.model.updateOne.mock.calls[1][0]).toMatchObject({ cleanupFence: 3, cleanupOwner: expect.any(String), cleanupLeaseUntil: { $gt: f.context.now } });
  });
  it('does not delete remotely if renewal loses ownership', async () => {
    const f = fixture({ renewal: { matchedCount: 0 } });
    expect(await processMediaCleanup(f.context)).toMatchObject({ processed: 0, failed: 1, ownershipLost: 1 });
    expect(f.destroy).not.toHaveBeenCalled();
  });
  it('retries an unconfirmed cloud delete below the limit and terminalizes at the limit', async () => {
    const f = fixture({ remoteResult: 'unknown' });
    expect(await processMediaCleanup(f.context)).toMatchObject({ failed: 1, processed: 0 });
    expect(f.model.updateOne.mock.calls[1][1].$set).toMatchObject({ cleanupStatus: 'PENDING', cleanupNextAttemptAt: expect.any(Date) });
    const last = fixture({ attempts: MAX_MEDIA_CLEANUP_ATTEMPTS - 1, remoteResult: 'unknown' });
    expect(await processMediaCleanup(last.context)).toMatchObject({ failed: 1, exhausted: 1 });
    expect(last.model.updateOne.mock.calls[1][1].$set.cleanupStatus).toBe('FAILED');
  });
  it('does not call the provider after a crashed final attempt', async () => {
    const f = fixture({ attempts: MAX_MEDIA_CLEANUP_ATTEMPTS });
    expect(await processMediaCleanup(f.context)).toMatchObject({ processed: 0, exhausted: 1, failed: 1 });
    expect(f.destroy).not.toHaveBeenCalled();
  });
});
