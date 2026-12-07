import { describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import { Table, TableSession } from '../src/modules/tables/tables.models.js';
import { TableGuestSession, TableOrderProposal } from '../src/modules/table-experience/table-experience.models.js';
import { TableServiceRequest, TableServiceStatusEvent } from '../src/modules/table-services/table-services.models.js';
import { runWithOccRetry } from '../src/modules/tables/tables.service.js';
import { confirmProposal } from '../src/modules/table-experience/table-experience.service.js';
import { bootstrapBody, confirmProposalBody, proposalScreenQuery } from '../src/modules/table-experience/table-experience.validation.js';

describe('Sprint 76 (SP-76) Table & Experience Integrity Suite', () => {
  it('TBL-D01: TableSession has covered index for activeOrderId and status', () => {
    const indexes = TableSession.schema.indexes();
    const hasCoveredIndex = indexes.some(
      ([fields]) => fields.activeOrderId === 1 && fields.status === 1
    );
    expect(hasCoveredIndex).toBe(true);
  });

  it('TBL-D02: TableOrderProposal has compound index { status: 1, createdAt: -1 }', () => {
    const indexes = TableOrderProposal.schema.indexes();
    const hasStatusCreatedIndex = indexes.some(
      ([fields]) => fields.status === 1 && fields.createdAt === -1
    );
    expect(hasStatusCreatedIndex).toBe(true);
  });

  it('TBL-D03: TableServiceRequest has compound indexes for status/createdAt and tableId/status/createdAt', () => {
    const indexes = TableServiceRequest.schema.indexes();
    const hasStatusCreated = indexes.some(
      ([fields]) => fields.status === 1 && fields.createdAt === -1
    );
    const hasTableStatusCreated = indexes.some(
      ([fields]) => fields.tableId === 1 && fields.status === 1 && fields.createdAt === -1
    );
    expect(hasStatusCreated).toBe(true);
    expect(hasTableStatusCreated).toBe(true);
  });

  it('TBL-D04: Table schema has capacity, locationZone, and reservation fields', () => {
    const paths = Table.schema.paths;
    expect(paths.capacity).toBeDefined();
    expect(paths.locationZone).toBeDefined();
    expect(paths.isReserved).toBeDefined();
    expect(paths.reservedFor).toBeDefined();
    expect(paths.reservedUntil).toBeDefined();
    expect(paths.reservationNotes).toBeDefined();

    // Verify rigid max 20 cap is removed in validation schemas
    const validBootstrap = bootstrapBody.safeParse({ tableNumber: 35 });
    expect(validBootstrap.success).toBe(true);
    const validQuery = proposalScreenQuery.safeParse({ tableNumber: '42' });
    expect(validQuery.success).toBe(true);
  });

  it('TBL-D05: TableSession schema has actualGuestCount and transferHistory', () => {
    const paths = TableSession.schema.paths;
    expect(paths.actualGuestCount).toBeDefined();
    expect(paths['transferHistory.0.fromTableId'] || paths.transferHistory).toBeDefined();
  });

  it('TBL-D07: Table schema has partial index for reservations { isReserved: 1, tableNumber: 1 }', () => {
    const indexes = Table.schema.indexes();
    const hasReservedIndex = indexes.some(
      ([fields, options]) =>
        fields.isReserved === 1 &&
        fields.tableNumber === 1 &&
        options?.partialFilterExpression?.isReserved === true
    );
    expect(hasReservedIndex).toBe(true);
  });

  it('TBL-D08: Mongoose schemas include proper ref relations', () => {
    expect(TableSession.schema.paths.tableId.options.ref).toBe('Table');
    expect(TableSession.schema.paths.customerId.options.ref).toBe('Customer');
    expect(TableSession.schema.paths.activeOrderId.options.ref).toBe('Order');
    expect(TableSession.schema.paths.openedBy.options.ref).toBe('Employee');

    expect(TableGuestSession.schema.paths.tableId.options.ref).toBe('Table');

    expect(TableOrderProposal.schema.paths.guestSessionId.options.ref).toBe('TableGuestSession');
    expect(TableOrderProposal.schema.paths.tableId.options.ref).toBe('Table');
    expect(TableOrderProposal.schema.paths.tableSessionId.options.ref).toBe('TableSession');
    expect(TableOrderProposal.schema.paths.confirmedOrderId.options.ref).toBe('Order');

    expect(TableServiceRequest.schema.paths.tableId.options.ref).toBe('Table');
    expect(TableServiceRequest.schema.paths.proposalId.options.ref).toBe('TableOrderProposal');
    expect(TableServiceRequest.schema.paths.handledBy.options.ref).toBe('Employee');

    expect(TableServiceStatusEvent.schema.paths.serviceRequestId.options.ref).toBe('TableServiceRequest');
  });

  it('TBL-D09: runWithOccRetry retries on OCC version conflicts and succeeds', async () => {
    let attempts = 0;
    const worker = vi.fn(async (attempt) => {
      attempts++;
      if (attempt < 2) {
        const error = new Error('OCC Conflict');
        error.name = 'VersionError';
        throw error;
      }
      return 'OCC_SUCCESS';
    });

    const result = await runWithOccRetry(worker, { maxRetries: 3, initialDelayMs: 5 });
    expect(result).toBe('OCC_SUCCESS');
    expect(attempts).toBe(3);
  });

  it('TBL-D10: TableServiceRequest has covered SLA aggregation index', () => {
    const indexes = TableServiceRequest.schema.indexes();
    const hasSlaIndex = indexes.some(
      ([fields]) =>
        fields.status === 1 &&
        fields.requestedAt === 1 &&
        fields.handledAt === 1 &&
        fields.responseDurationSeconds === 1
    );
    expect(hasSlaIndex).toBe(true);
  });

  it('TBL-D11: TableGuestSession has token lookup index { tokenHash: 1, status: 1, expiresAt: 1 }', () => {
    const indexes = TableGuestSession.schema.indexes();
    const hasTokenIndex = indexes.some(
      ([fields]) => fields.tokenHash === 1 && fields.status === 1 && fields.expiresAt === 1
    );
    expect(hasTokenIndex).toBe(true);
  });

  it('TBL-D12: TableOrderProposal has index { confirmedOrderId: 1 }', () => {
    const indexes = TableOrderProposal.schema.indexes();
    const hasConfirmedOrderIndex = indexes.some(
      ([fields]) => fields.confirmedOrderId === 1
    );
    expect(hasConfirmedOrderIndex).toBe(true);
  });

  it('TBL-D13: TableGuestSession has partial TTL index for terminal statuses', () => {
    const indexes = TableGuestSession.schema.indexes();
    const hasPartialTtl = indexes.some(
      ([fields, options]) =>
        fields.expiresAt === 1 &&
        options?.expireAfterSeconds === 86400 &&
        options?.partialFilterExpression?.status?.$in?.includes('CLOSED')
    );
    expect(hasPartialTtl).toBe(true);
  });

  it('TBL-C17: confirmProposalBody allows omitting expectedTableVersion', () => {
    const valid = confirmProposalBody.safeParse({ expectedVersion: 2 });
    expect(valid.success).toBe(true);
    expect(valid.data.expectedVersion).toBe(2);
    expect(valid.data.expectedTableVersion).toBeUndefined();
  });

  it('TBL-C17: confirmProposal executes in a single atomic transaction without client-provided table version', async () => {
    const proposalId = new mongoose.Types.ObjectId();
    const tableId = new mongoose.Types.ObjectId();
    const guestSessionId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    const mockProposal = {
      _id: proposalId,
      tableId,
      guestSessionId,
      tableNumber: 5,
      version: 1,
      items: [
        {
          productId: new mongoose.Types.ObjectId(),
          productSizeId: new mongoose.Types.ObjectId(),
          quantity: 2,
          notes: ''
        }
      ],
      save: vi.fn().mockResolvedValue(true)
    };

    const mockTable = {
      _id: tableId,
      tableNumber: 5,
      version: 4,
      outOfService: false
    };

    const mockOrder = {
      _id: orderId,
      tableNumber: '5',
      save: vi.fn().mockResolvedValue(true)
    };

    const context = {
      session: {},
      actorId: new mongoose.Types.ObjectId(),
      actorType: 'EMPLOYEE',
      requestId: 'test-request-sp76',
      sequenceModel: { findOneAndUpdate: vi.fn().mockResolvedValue({ value: 4 }) },
      auditModel: { create: vi.fn().mockResolvedValue([{}]) },
      outboxModel: { create: vi.fn().mockResolvedValue([{}]) },
      tableGuestModels: {
        TableOrderProposal: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(mockProposal)
          })
        },
        Table: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(mockTable)
          })
        }
      },
      tablesModels: {
        TableSession: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(null)
          })
        }
      },
      tablesModule: {
        open: vi.fn().mockResolvedValue({
          order: mockOrder,
          session: { _id: new mongoose.Types.ObjectId(), tableNumber: 5 }
        })
      },
      guestOrderModels: {
        Order: {
          findById: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(mockOrder)
          })
        }
      }
    };

    // Client only provides expectedVersion
    const result = await confirmProposal(proposalId, { expectedVersion: 1 }, context);
    expect(result.proposal.status).toBe('CONFIRMED');
    expect(result.proposal.confirmedOrderId).toEqual(orderId);
    expect(context.tablesModule.open).toHaveBeenCalledWith(
      tableId,
      expect.objectContaining({ expectedTableVersion: 4 }),
      expect.any(Object)
    );
  });
});