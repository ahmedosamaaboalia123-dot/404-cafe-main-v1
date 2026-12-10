import { describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import { Table, TableSession } from '../src/modules/tables/tables.models.js';
import { TableGuestSession, TableOrderProposal } from '../src/modules/table-experience/table-experience.models.js';
import { TableServiceRequest, TableServiceStatusEvent } from '../src/modules/table-services/table-services.models.js';
import { resolveGuestSession } from '../src/modules/table-experience/table-experience.middleware.js';
import { ensureDefaultTables, openTableOrder, reserveTable, releaseTableReservation } from '../src/modules/tables/tables.service.js';
import { tableDto, sessionDto } from '../src/modules/tables/tables.mapper.js';
import { hashToken } from '../src/shared/utils/hash-token.js';

describe('Sprint 77 (SP-77) Table Services, Outbox & OCC Resiliency Suite', () => {
  it('TBL-D14: resolveGuestSession updates status via updateOne without calling save() on expiry', async () => {
    const rawToken = 'test-token-12345';
    const expiredDate = new Date(Date.now() - 3600000);
    const mockSession = {
      _id: new mongoose.Types.ObjectId(),
      status: 'ACTIVE',
      expiresAt: expiredDate,
      save: vi.fn()
    };

    const updateOneMock = vi.fn().mockResolvedValue({ modifiedCount: 1 });
    const context = {
      now: new Date(),
      tableGuestModels: {
        TableGuestSession: {
          findOne: vi.fn().mockReturnValue({
            select: vi.fn().mockResolvedValue(mockSession)
          }),
          updateOne: updateOneMock
        }
      }
    };

    await expect(resolveGuestSession(rawToken, context)).rejects.toThrow();
    expect(mockSession.save).not.toHaveBeenCalled();
    expect(updateOneMock).toHaveBeenCalledWith(
      { _id: mockSession._id },
      { $set: { status: 'EXPIRED' } }
    );
  });

  it('TBL-D16: TableServiceRequest has compound indexes on tableSessionId and proposalId with status', () => {
    const indexes = TableServiceRequest.schema.indexes();
    const hasSessionIndex = indexes.some(
      ([fields]) => fields.tableSessionId === 1 && fields.status === 1
    );
    const hasProposalIndex = indexes.some(
      ([fields]) => fields.proposalId === 1 && fields.status === 1
    );
    expect(hasSessionIndex).toBe(true);
    expect(hasProposalIndex).toBe(true);
  });

  it('TBL-D17: openTableOrder correctly propagates non-table order errors and does not misdiagnose as occupied', async () => {
    const tableId = new mongoose.Types.ObjectId();
    const mockTable = {
      _id: tableId,
      tableNumber: 8,
      version: 0,
      outOfService: false,
      isReserved: false,
      save: vi.fn().mockResolvedValue(true)
    };
    const mockSession = {
      _id: new mongoose.Types.ObjectId(),
      status: 'OPEN',
      save: vi.fn().mockResolvedValue(true)
    };

    const context = {
      session: {},
      actorId: new mongoose.Types.ObjectId(),
      sequenceModel: { findOneAndUpdate: vi.fn().mockResolvedValue({ value: 5 }) },
      auditModel: { create: vi.fn().mockResolvedValue([{}]) },
      outboxModel: { create: vi.fn().mockResolvedValue([{}]) },
      tablesModels: {
        Table: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(mockTable)
          })
        },
        TableSession: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(null)
          }),
          create: vi.fn().mockResolvedValue([mockSession])
        }
      },
      tablesOrderModule: {
        confirm: vi.fn().mockRejectedValue(new Error('INVOICE_GENERATION_FAILED'))
      }
    };

    await expect(
      openTableOrder(tableId, { expectedTableVersion: 0, items: [] }, context)
    ).rejects.toThrow('INVOICE_GENERATION_FAILED');
  });

  it('TBL-D18: TableOrderProposal has compound index { tableNumber: 1, status: 1, createdAt: -1 }', () => {
    const indexes = TableOrderProposal.schema.indexes();
    const hasTableNumberIndex = indexes.some(
      ([fields]) => fields.tableNumber === 1 && fields.status === 1 && fields.createdAt === -1
    );
    expect(hasTableNumberIndex).toBe(true);
  });

  it('TBL-D19: TableServiceStatusEvent has compound index { serviceRequestId: 1, createdAt: 1 }', () => {
    const indexes = TableServiceStatusEvent.schema.indexes();
    const hasTimelineIndex = indexes.some(
      ([fields]) => fields.serviceRequestId === 1 && fields.createdAt === 1
    );
    expect(hasTimelineIndex).toBe(true);
  });

  it('TBL-D20: operationRequestId unique sparse index exists across models', () => {
    const checkOpIndex = (schema) =>
      schema.indexes().some(([fields, opt]) => fields.operationRequestId === 1 && opt?.unique === true);

    expect(checkOpIndex(Table.schema)).toBe(true);
    expect(checkOpIndex(TableSession.schema)).toBe(true);
    expect(checkOpIndex(TableGuestSession.schema)).toBe(true);
    expect(checkOpIndex(TableOrderProposal.schema)).toBe(true);
    expect(checkOpIndex(TableServiceRequest.schema)).toBe(true);
  });

  it('TBL-D21: TableSession has index on status and updatedAt for stuck session monitoring', () => {
    const indexes = TableSession.schema.indexes();
    const hasStatusUpdatedIndex = indexes.some(
      ([fields]) => fields.status === 1 && fields.updatedAt === 1
    );
    expect(hasStatusUpdatedIndex).toBe(true);
  });

  it('TBL-D22: ensureDefaultTables fast-paths when tables already exist to avoid multi-node locks', async () => {
    const bulkWriteMock = vi.fn();
    const context = {
      tablesModels: {
        Table: {
          countDocuments: vi.fn().mockResolvedValue(20),
          bulkWrite: bulkWriteMock
        }
      }
    };

    const result = await ensureDefaultTables(context);
    expect(result.ensured).toBe(20);
    expect(result.created).toBe(0);
    expect(bulkWriteMock).not.toHaveBeenCalled();
  });

  it('TBL-S09: tableDto and sessionDto map all newly added architectural fields', () => {
    const mockTable = {
      _id: new mongoose.Types.ObjectId(),
      tableNumber: 3,
      capacity: 6,
      section: 'TERRACE',
      locationZone: 'TERRACE',
      isReserved: true,
      reservedFor: 'أحمد محمود',
      reservedUntil: new Date('2026-11-12T20:00:00Z'),
      reservationNotes: 'طاولة بجوار النافذة',
      outOfService: false,
      version: 2
    };

    const mappedTable = tableDto(mockTable);
    expect(mappedTable.locationZone).toBe('TERRACE');
    expect(mappedTable.reservedFor).toBe('أحمد محمود');
    expect(mappedTable.reservationNotes).toBe('طاولة بجوار النافذة');

    const fromId = new mongoose.Types.ObjectId();
    const toId = new mongoose.Types.ObjectId();
    const mockSession = {
      _id: new mongoose.Types.ObjectId(),
      sessionNumber: 'TS-00000001',
      tableId: toId,
      tableNumber: 4,
      guestCount: 2,
      actualGuestCount: 3,
      customerPhone: '01012345678',
      status: 'OPEN',
      openedBy: new mongoose.Types.ObjectId(),
      closedBy: null,
      transferHistory: [
        { fromTableId: fromId, toTableId: toId, transferredAt: new Date(), reason: 'طلب الزبون' }
      ],
      version: 1
    };

    const mappedSession = sessionDto(mockSession);
    expect(mappedSession.actualGuestCount).toBe(3);
    expect(mappedSession.openedBy).toBe(String(mockSession.openedBy));
    expect(mappedSession.transferHistory.length).toBe(1);
    expect(mappedSession.transferHistory[0].reason).toBe('طلب الزبون');
  });

  it('TBL-S12: recordTableEvent uses transactional outbox instead of uncommitted realtime fanout', async () => {
    const tableId = new mongoose.Types.ObjectId();
    const realtimeEmit = vi.fn();
    const mockTable = {
      _id: tableId,
      tableNumber: 9,
      version: 0,
      outOfService: false,
      save: vi.fn().mockResolvedValue(true)
    };

    const context = {
      session: {},
      realtime: { emit: realtimeEmit },
      actorId: new mongoose.Types.ObjectId(),
      sequenceModel: { findOneAndUpdate: vi.fn().mockResolvedValue({ value: 1 }) },
      auditModel: { create: vi.fn().mockResolvedValue([{}]) },
      outboxModel: { create: vi.fn().mockResolvedValue([{}]) },
      tablesModels: {
        Table: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(mockTable)
          })
        },
        TableSession: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(null)
          })
        }
      }
    };

    await reserveTable(
      tableId,
      {
        customerName: 'سارة',
        customerPhone: '01099887766',
        reservedAt: new Date(),
        expectedVersion: 0
      },
      context
    );

    expect(realtimeEmit).not.toHaveBeenCalled();
    expect(context.outboxModel.create).toHaveBeenCalledWith(
      [expect.objectContaining({
        aggregateType: 'Table',
        aggregateId: String(tableId),
        eventType: 'table.reserved',
        status: 'PENDING'
      })],
      expect.objectContaining({ session: context.session })
    );
  });

  it('TBL-S15: reserveTable and releaseTableReservation set and clear reservation fields correctly', async () => {
    const tableId = new mongoose.Types.ObjectId();
    const mockTable = {
      _id: tableId,
      tableNumber: 2,
      version: 0,
      outOfService: false,
      save: vi.fn().mockResolvedValue(true)
    };

    const context = {
      session: {},
      actorId: new mongoose.Types.ObjectId(),
      sequenceModel: { findOneAndUpdate: vi.fn().mockResolvedValue({ value: 1 }) },
      auditModel: { create: vi.fn().mockResolvedValue([{}]) },
      outboxModel: { create: vi.fn().mockResolvedValue([{}]) },
      tablesModels: {
        Table: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(mockTable)
          })
        },
        TableSession: {
          findOne: vi.fn().mockReturnValue({
            session: vi.fn().mockResolvedValue(null)
          })
        }
      }
    };

    const reserved = await reserveTable(
      tableId,
      {
        customerName: 'كريم خالد',
        customerPhone: '01122334455',
        reservedAt: '2026-11-12T19:00:00Z',
        reservedUntil: '2026-11-12T21:00:00Z',
        notes: 'VIP',
        expectedVersion: 0
      },
      context
    );

    expect(reserved.isReserved).toBe(true);
    expect(reserved.reservedFor).toBe('كريم خالد');
    expect(reserved.reservationNotes).toBe('VIP');

    const released = await releaseTableReservation(tableId, { expectedVersion: 0 }, context);
    expect(released.isReserved).toBe(false);
    expect(released.reservedFor).toBeUndefined();
    expect(released.reservedUntil).toBeUndefined();
  });
});