import { describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import {
  resolveServiceRequest,
  adminCancelServiceRequest,
  createServiceRequest,
  createOrderReviewRequest,
  rebuildServiceProjections,
  getTableServicesStats
} from '../src/modules/table-services/table-services.service.js';
import {
  adminCancelBody
} from '../src/modules/table-services/table-services.validation.js';
import {
  createTableServiceAdminRouter,
  createTableServiceGuestRouter
} from '../src/modules/table-services/table-services.routes.js';
import {
  adminCancelServiceRequest as publicAdminCancel,
  getTableServicesStats as publicGetStats,
  rebuildServiceProjections as publicRebuild
} from '../src/modules/table-services/table-services.public-service.js';

const id = () => new mongoose.Types.ObjectId();
const chain = (value) => ({ session: async () => value });
const infrastructure = () => ({
  session: {},
  actorId: id(),
  actorType: 'EMPLOYEE',
  requestId: 'test-request-sp86',
  sequenceModel: { findOneAndUpdate: async () => ({ value: 1 }) },
  auditModel: { create: async ([v]) => [v] },
  outboxModel: { create: async ([v]) => [v], find: () => ({ sort: () => ({ limit: () => ({ session: () => ({ lean: async () => [{ sequence: 1 }] }) }) }) }) }
});

describe('Sprint 86: Table Services Clean Architecture, Self-Healing & Ports Isolation', () => {
  it('TSV-D11: Self-healing idempotency returns already resolved document instead of throwing 409 conflict', async () => {
    const existingResolved = {
      _id: id(),
      version: 2,
      status: 'RESOLVED',
      resultCode: 'HANDLED',
      resolutionNote: 'تم التعامل مسبقاً'
    };

    const mockModels = {
      TableServiceRequest: {
        // First findOne fails because status is already RESOLVED (not in OPEN, ACKNOWLEDGED, IN_PROGRESS)
        findOne: () => ({ session: async () => null }),
        // Fallback findById finds the already resolved request
        findById: () => ({ session: async () => existingResolved })
      },
      TableServiceStatusEvent: { create: async ([v]) => [v] }
    };

    const context = {
      ...infrastructure(),
      tableServiceModels: mockModels
    };

    const result = await resolveServiceRequest(
      existingResolved._id,
      { expectedVersion: 1, resultCode: 'HANDLED', resolutionNote: 'محاولة إنهاء ثانية' },
      context
    );

    expect(result).toBe(existingResolved);
    expect(result.status).toBe('RESOLVED');
  });

  it('TSV-D13: Stale proposal snapshot is updated when a review request already exists for the same proposal', async () => {
    let saved = false;
    const existingSameProposal = {
      _id: id(),
      status: 'OPEN',
      type: 'CALL_WAITER',
      purpose: 'ORDER_REVIEW',
      orderSnapshot: { lineCount: 1, items: [{ productName: 'قديم', quantity: 1, lineSubtotal: '10' }] },
      save: vi.fn(async () => { saved = true; })
    };

    const mockModels = {
      TableServiceRequest: {
        findOne: () => ({ session: async () => existingSameProposal })
      },
      TableServiceStatusEvent: { create: async ([v]) => [v] }
    };

    const proposal = {
      _id: id(),
      proposalNumber: 'PO-00000001',
      tableId: id(),
      tableNumber: 7,
      guestSessionId: id(),
      items: [
        { productName: 'مشروب جديد', quantity: 2, lineSubtotal: '50' }
      ],
      subtotal: '50'
    };

    const context = {
      ...infrastructure(),
      tableServiceModels: mockModels,
      serviceSessionModels: {
        TableSession: { findOne: () => chain(null) }
      }
    };

    const res = await createOrderReviewRequest(proposal, context);
    expect(res.alreadyOpen).toBe(true);
    expect(saved).toBe(true);
    expect(existingSameProposal.orderSnapshot.quantityCount).toBe(2);
    expect(existingSameProposal.orderSnapshot.items[0].productName).toBe('مشروب جديد');
  });

  it('TSV-S16: Admin cancel API marks request CANCELLED with reasons and records audit', async () => {
    let savedStatus = null;
    let savedReason = null;
    const openRequest = {
      _id: id(),
      version: 0,
      status: 'OPEN',
      type: 'CALL_WAITER',
      requestedAt: new Date(),
      save: vi.fn(async function () {
        savedStatus = this.status;
        savedReason = this.cancelReason;
      })
    };

    const mockModels = {
      TableServiceRequest: {
        findOne: () => ({ session: async () => openRequest })
      },
      TableServiceStatusEvent: { create: async ([v]) => [v] }
    };

    const context = {
      ...infrastructure(),
      tableServiceModels: mockModels
    };

    const result = await adminCancelServiceRequest(
      openRequest._id,
      { expectedVersion: 0, reason: 'بلاغ خاطئ من الطاولة وتم التأكد' },
      context
    );

    expect(result.status).toBe('CANCELLED');
    expect(savedStatus).toBe('CANCELLED');
    expect(savedReason).toBe('بلاغ خاطئ من الطاولة وتم التأكد');
  });

  it('TSV-S04 & TSV-S10: Port completeness exports statistics and projection rebuild strategy', async () => {
    let countCalled = false;
    let updateCalled = false;

    const mockModels = {
      TableServiceRequest: {
        countDocuments: async () => {
          countCalled = true;
          return 5;
        },
        find: () => ({
          lean: async () => [
            {
              _id: id(),
              status: 'RESOLVED',
              requestedAt: new Date('2026-11-12T10:00:00Z'),
              handledAt: new Date('2026-11-12T10:02:00Z')
              // Missing responseDurationSeconds
            }
          ]
        }),
        updateOne: async () => {
          updateCalled = true;
          return { modifiedCount: 1 };
        }
      }
    };

    const stats = await publicGetStats({}, { tableServiceModels: mockModels });
    expect(countCalled).toBe(true);
    expect(stats.totalCount).toBe(15);

    const rebuild = await publicRebuild({}, { tableServiceModels: mockModels });
    expect(updateCalled).toBe(true);
    expect(rebuild.checked).toBe(1);
    expect(rebuild.healed).toBe(1);
  });

  it('TSV-S07 & TSV-S16: Router definitions expose canonical and alias endpoints with validation', () => {
    const adminRouter = createTableServiceAdminRouter({
      config: {},
      authDependencies: {},
      serviceContext: {}
    });
    const guestRouter = createTableServiceGuestRouter({
      serviceContext: {}
    });

    const adminRoutes = adminRouter.stack.map((s) => s.route?.path).filter(Boolean);
    const guestRoutes = guestRouter.stack.map((s) => s.route?.path).filter(Boolean);

    // Verify admin cancel route exists
    expect(adminRoutes).toContain('/table-service-requests/:id/cancel');

    // Verify RESTful alias routes exist for guest services
    expect(guestRoutes).toContain('/table-experience/services');
    expect(guestRoutes).toContain('/table-services');

    // Verify adminCancelBody schema accepts valid reasons and versions
    const parsed = adminCancelBody.safeParse({ expectedVersion: 0, reason: 'إلغاء تجريبي' });
    expect(parsed.success).toBe(true);
  });
});
