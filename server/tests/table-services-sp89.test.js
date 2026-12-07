import { describe, expect, it, vi } from 'vitest';
import { PROBLEM_CATEGORIES, SERVICE_TYPES } from '../src/modules/table-services/table-services.constants.js';
import { serviceBody } from '../src/modules/table-services/table-services.validation.js';
import { rebuildServiceProjections } from '../src/modules/table-services/table-services.service.js';

describe('SP-89 Table Services', () => {
  it('TSV-C07: validation uses the shared SERVICE_TYPES enum', () => {
    for (const type of SERVICE_TYPES) {
      const body = type === 'REPORT_PROBLEM' ? { type, details: 'مشكلة' } : { type };
      expect(serviceBody.safeParse(body).success).toBe(true);
    }
    expect(serviceBody.safeParse({ type: 'NOPE' }).success).toBe(false);
  });

  it('TSV-C15: problemCategory rejects free-form strings', () => {
    const ok = serviceBody.safeParse({
      type: 'REPORT_PROBLEM',
      details: 'تفاصيل',
      problemCategory: PROBLEM_CATEGORIES[0]
    });
    const bad = serviceBody.safeParse({
      type: 'REPORT_PROBLEM',
      details: 'تفاصيل',
      problemCategory: 'anything goes'
    });
    expect(ok.success).toBe(true);
    expect(bad.success).toBe(false);
  });

  it('TSV-C13: rebuildServiceProjections heals with a single bulkWrite', async () => {
    const rows = [1, 2, 3].map((n) => ({
      _id: n,
      status: 'RESOLVED',
      requestedAt: new Date('2026-11-13T00:00:00Z'),
      handledAt: new Date('2026-11-13T00:01:00Z')
    }));
    const bulkWrite = vi.fn(async () => ({}));
    const updateOne = vi.fn();
    const res = await rebuildServiceProjections(
      {},
      {
        tableServiceModels: {
          TableServiceRequest: { find: () => ({ lean: async () => rows }), bulkWrite, updateOne }
        }
      }
    );
    expect(res).toEqual({ checked: 3, healed: 3 });
    expect(bulkWrite).toHaveBeenCalledTimes(1);
    expect(updateOne).not.toHaveBeenCalled();
  });
});
