import { describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import { submitProposal, reviewProposal } from '../src/modules/table-experience/table-experience.service.js';

const id = () => new mongoose.Types.ObjectId();
const infrastructure = () => ({
  session: {},
  actorId: id(),
  actorType: 'EMPLOYEE',
  requestId: 'test-request',
  sequenceModel: { findOneAndUpdate: async () => ({ value: 4 }) },
  auditModel: { create: async ([v]) => [v] },
  outboxModel: { create: async ([v]) => [v] }
});

describe('Sprint 83: Parallel Snapshot Pricing (TBL-C16) & Proposal Performance', () => {
  it('TBL-C16: submitProposal executes item snapshot fetching in parallel Promise.all', async () => {
    let parallelCallCount = 0;
    let concurrentCalls = 0;
    let maxConcurrent = 0;

    const mockSnapshot = async ({ productId }) => {
      concurrentCalls++;
      maxConcurrent = Math.max(maxConcurrent, concurrentCalls);
      await new Promise((resolve) => setTimeout(resolve, 10));
      concurrentCalls--;
      parallelCallCount++;
      return {
        product: { name: `Product ${productId}`, isAvailable: true },
        type: { name: 'Standard' },
        size: { name: 'Regular', isAvailable: true },
        unitSellingPrice: '15.00',
        addons: [{ price: '2.00' }]
      };
    };

    let stored;
    const fakeGuest = {
      _id: id(),
      tableId: id(),
      tableNumber: 12
    };

    const context = {
      ...infrastructure(),
      tableGuestModels: {
        TableOrderProposal: {
          create: async ([v]) => {
            stored = { _id: id(), version: 0, status: 'WAITING_WAITER', ...v };
            return [stored];
          }
        }
      },
      guestProductsPort: {
        snapshot: mockSnapshot
      },
      tableServicesPort: {
        notifyProposal: vi.fn(async () => ({ serviceRequest: null }))
      }
    };

    const input = {
      items: [
        { productId: 'p1', productSizeId: 's1', addonIds: ['a1'], quantity: 2 },
        { productId: 'p2', productSizeId: 's2', addonIds: ['a2'], quantity: 1 },
        { productId: 'p3', productSizeId: 's3', addonIds: [], quantity: 3 }
      ]
    };

    const result = await submitProposal(fakeGuest, input, context);
    expect(parallelCallCount).toBe(3);
    expect(maxConcurrent).toBeGreaterThan(1);
    expect(result.proposal.items.length).toBe(3);
    expect(String(result.proposal.subtotal)).toBe('102');
  });

  it('TBL-C16: reviewProposal with item overrides executes snapshots concurrently', async () => {
    let concurrentCalls = 0;
    let maxConcurrent = 0;

    const mockSnapshot = async ({ productId }) => {
      concurrentCalls++;
      maxConcurrent = Math.max(maxConcurrent, concurrentCalls);
      await new Promise((resolve) => setTimeout(resolve, 10));
      concurrentCalls--;
      return {
        product: { name: `Product ${productId}` },
        type: { name: 'Hot' },
        size: { name: 'Large' },
        unitSellingPrice: '20.00',
        addons: []
      };
    };

    const fakeDoc = {
      _id: id(),
      version: 1,
      status: 'WAITING_WAITER',
      eventSequence: 1,
      items: [],
      subtotal: '0',
      save: vi.fn(async () => {})
    };

    const context = {
      ...infrastructure(),
      tableGuestModels: {
        TableOrderProposal: {
          findOne: () => ({
            session: async () => fakeDoc
          })
        }
      },
      guestProductsPort: {
        snapshot: mockSnapshot
      }
    };

    const transition = {
      expectedVersion: 1,
      to: 'UNDER_REVIEW',
      items: [
        { productId: 'p10', productSizeId: 's10', addonIds: [], quantity: 1 },
        { productId: 'p20', productSizeId: 's20', addonIds: [], quantity: 2 }
      ]
    };

    const reviewed = await reviewProposal(String(fakeDoc._id), transition, context);
    expect(reviewed.status).toBe('UNDER_REVIEW');
    expect(maxConcurrent).toBeGreaterThan(1);
    expect(reviewed.items.length).toBe(2);
    expect(String(reviewed.subtotal)).toBe('60');
  });
});
