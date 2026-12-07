import { describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import {
  getServicesScreen
} from '../src/modules/table-services/table-services.queries.js';
import {
  resolveProposalServices,
  closeSessionServices
} from '../src/modules/table-services/table-services.service.js';

const id = () => new mongoose.Types.ObjectId();
const chain = (value) => ({ session: async () => value });
const infrastructure = () => ({
  session: {},
  actorId: id(),
  actorType: 'EMPLOYEE',
  requestId: 'test-request',
  sequenceModel: { findOneAndUpdate: async () => ({ value: 6 }) },
  auditModel: { create: async ([v]) => [v] },
  outboxModel: { create: async ([v]) => [v] }
});

describe('Sprint 85: Table Services Clean Architecture, Sort Inversion & Realtime Sync', () => {
  it('TSV-F16 & TSV-C02: completed tab sorts descending (newest first) and does not query otherRows', async () => {
    let capturedSort = null;

    const mockRequest = {
      _id: id(),
      serviceRequestNumber: 'SR-00000099',
      status: 'RESOLVED',
      type: 'CALL_WAITER',
      requestedAt: new Date('2026-11-12T10:00:00Z'),
      handledAt: new Date('2026-11-12T10:02:00Z'),
      responseDurationSeconds: 120,
      version: 1
    };

    const context = {
      tableServiceModels: {
        TableServiceRequest: {
          find: () => ({
            lean: async () => [mockRequest],
            sort: (s) => {
              capturedSort = s;
              return {
                skip: () => ({
                  limit: () => ({
                    lean: async () => [mockRequest]
                  })
                })
              };
            }
          }),
          countDocuments: async () => 1
        }
      }
    };

    const screen = await getServicesScreen({ tab: 'completed', page: 1, limit: 10 }, context);

    expect(capturedSort).toEqual({ requestedAt: -1, _id: -1 });
    expect(screen.completedRequests).toHaveLength(1);
    expect(screen.openRequests).toHaveLength(0);
    expect(screen.completedRequests[0].id).toBe(String(mockRequest._id));
  });

  it('TSV-F18 & TSV-D05: resolveProposalServices enqueues domain event on outbox for realtime broadcast', async () => {
    const proposalId = id();
    const serviceRequestId = id();
    const recordedEvents = [];

    const mockService = {
      _id: serviceRequestId,
      proposalId,
      status: 'OPEN',
      type: 'CALL_WAITER',
      tableNumberSnapshot: 7,
      save: vi.fn()
    };

    const context = {
      ...infrastructure(),
      orderNumber: 'ORD-101',
      outboxModel: {
        create: async ([ev]) => {
          recordedEvents.push(ev);
          return [ev];
        }
      },
      tableServiceModels: {
        TableServiceRequest: {
          find: () => chain([mockService])
        },
        TableServiceStatusEvent: {
          create: async () => []
        }
      }
    };

    const result = await resolveProposalServices(proposalId, context);
    expect(result.resolved).toBe(1);
    expect(mockService.status).toBe('RESOLVED');
    expect(recordedEvents.some((e) => e.eventType === 'table-service.resolved')).toBe(true);
  });

  it('TSV-D04: closeSessionServices records resolved/cancelled events to Outbox for real-time room sync', async () => {
    const tableSessionId = id();
    const billService = {
      _id: id(),
      tableSessionId,
      status: 'OPEN',
      type: 'BILL_REQUEST',
      tableNumberSnapshot: 4,
      save: vi.fn()
    };
    const otherService = {
      _id: id(),
      tableSessionId,
      status: 'OPEN',
      type: 'WATER_REQUEST',
      tableNumberSnapshot: 4,
      save: vi.fn()
    };

    const outboxRecords = [];

    const context = {
      ...infrastructure(),
      outboxModel: {
        create: async ([ev]) => {
          outboxRecords.push(ev);
          return [ev];
        }
      },
      tableServiceModels: {
        TableServiceRequest: {
          find: () => chain([billService, otherService])
        },
        TableServiceStatusEvent: {
          create: async () => []
        }
      }
    };

    const outcome = await closeSessionServices(tableSessionId, context);
    expect(outcome.resolved).toBe(1);
    expect(outcome.cancelled).toBe(1);
    expect(outboxRecords.some((e) => e.eventType === 'table-service.resolved')).toBe(true);
    expect(outboxRecords.some((e) => e.eventType === 'table-service.cancelled')).toBe(true);
  });
});
