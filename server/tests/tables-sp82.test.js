import { describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import { isRoomAllowed } from '../src/modules/realtime/realtime.rooms.js';
import { sessionDto } from '../src/modules/tables/tables.mapper.js';
import { reopenTableSession } from '../src/modules/tables/tables.service.js';
import { createTablesOutboundPort, defaultTablesPorts } from '../src/modules/tables/tables.ports.js';

describe('Sprint 82: Seating Metrics, Deadlock Resolution, Realtime Rooms, Idempotency & Proposal Sequences', () => {
  it('TBL-06: sessionDto includes turnoverDurationMinutes and capacity metrics', () => {
    const rawSession = {
      _id: new mongoose.Types.ObjectId(),
      sessionNumber: 'TS-00000001',
      tableId: new mongoose.Types.ObjectId(),
      tableNumber: 5,
      guestCount: 3,
      actualGuestCount: 3,
      status: 'CLOSED',
      openedAt: new Date(Date.now() - 45 * 60 * 1000),
      closedAt: new Date(),
      turnoverDurationMinutes: 45,
      version: 2
    };

    const dto = sessionDto(rawSession);
    expect(dto.turnoverDurationMinutes).toBe(45);
    expect(dto.guestCount).toBe(3);
    expect(dto.status).toBe('CLOSED');
  });

  it('TBL-S03: isRoomAllowed allows admin:tables for identities with tables.read, tables.manage, or orders.manage', () => {
    expect(isRoomAllowed('admin:tables', { kind: 'employee', permissions: ['tables.read'] })).toBe(true);
    expect(isRoomAllowed('admin:tables', { kind: 'employee', permissions: ['tables.manage'] })).toBe(true);
    expect(isRoomAllowed('admin:tables', { kind: 'employee', permissions: ['orders.manage'] })).toBe(true);
    expect(isRoomAllowed('admin:tables', { kind: 'employee', permissions: ['orders.read'] })).toBe(true);
    expect(isRoomAllowed('admin:tables', { kind: 'employee', permissions: ['inventory.read'] })).toBe(false);
  });

  it('TBL-S06: reopenTableSession recovers session from CLOSING state back to OPEN', async () => {
    const sessionId = new mongoose.Types.ObjectId();
    const sessionDoc = {
      _id: sessionId,
      tableNumber: 7,
      status: 'CLOSING',
      eventSequence: 3,
      version: 1,
      save: vi.fn().mockResolvedValue(true)
    };

    const mockModels = {
      TableSession: {
        findOne: vi.fn().mockReturnValue({
          session: vi.fn().mockResolvedValue(sessionDoc)
        })
      }
    };

    const result = await reopenTableSession(
      sessionId,
      { expectedVersion: 1 },
      {
        session: {},
        tablesModels: mockModels,
        auditModel: { create: async ([v]) => [v] },
        outboxModel: { create: async ([v]) => [v] },
        sequenceModel: { findOneAndUpdate: async () => ({ value: 4 }) }
      }
    );

    expect(result.session.status).toBe('OPEN');
    expect(sessionDoc.save).toHaveBeenCalled();
  });

  it('TBL-S08: createTablesOutboundPort exports reopenSession and defaultTablesPorts includes collectCard', () => {
    const mockService = {
      openTableOrder: vi.fn(),
      closeTableSession: vi.fn(),
      transferTableSession: vi.fn(),
      voidTableOrderItem: vi.fn(),
      cancelTableSession: vi.fn(),
      reopenTableSession: vi.fn()
    };

    const port = createTablesOutboundPort(mockService);
    expect(port.reopenSession).toBe(mockService.reopenTableSession);
    expect(defaultTablesPorts.payments.collectCard).toBeDefined();
  });
});
