import { describe, expect, it, vi } from 'vitest';
import { createAuditController } from '../src/modules/audit/audit.controller.js';

describe('G14 public audit health response', () => {
  it('does not query or reveal the audit ledger size', async () => {
    const auditModel = { estimatedDocumentCount: vi.fn() };
    const response = {
      locals: { requestId: 'health-check' },
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis()
    };
    await createAuditController({ serviceContext: { auditModel } }).health({}, response);
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json.mock.calls[0][0].data).toEqual({
      status: 'HEALTHY', module: 'AUDIT_LEDGER', ledgerReady: true
    });
    expect(auditModel.estimatedDocumentCount).not.toHaveBeenCalled();
  });
});
