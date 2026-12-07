import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { createServiceRequest } from '../src/modules/table-services/table-services.service.js';
import { getGuestActiveServices } from '../src/modules/table-services/table-services.queries.js';
import { serviceRequestDto } from '../src/modules/table-services/table-services.mapper.js';

const id = () => new mongoose.Types.ObjectId();
const chain = (value) => ({ session: async () => value });

const infrastructure = () => ({
  session: {},
  actorId: id(),
  actorType: 'GUEST',
  requestId: 'sp87-test-request',
  sequenceModel: { findOneAndUpdate: async () => ({ value: 12 }) },
  auditModel: { create: async ([v]) => [v] },
  outboxModel: { create: vi.fn(async ([v]) => [v]) }
});

describe('SP-87 Table Services', () => {
  it('TSV-F10: duplicate call increments repeatCount, sets lastRepeatedAt, and emits table-service.repeated', async () => {
    const guestSession = {
      _id: id(),
      tableId: id(),
      tableNumber: 7,
      status: 'ACTIVE'
    };
    const openDuplicate = {
      _id: id(),
      tableId: guestSession.tableId,
      tableNumberSnapshot: 7,
      tableSessionId: guestSession._id,
      type: 'CALL_WAITER',
      status: 'OPEN',
      repeatCount: 1,
      requestedAt: new Date('2026-11-13T00:00:00Z'),
      save: vi.fn(async function () { return this; })
    };
    const context = {
      ...infrastructure(),
      tableServiceModels: {
        TableServiceRequest: {
          findOne: () => chain(openDuplicate),
          create: vi.fn()
        }
      },
      serviceSessionModels: {
        TableSession: {
          findOne: async () => null
        }
      }
    };

    const result = await createServiceRequest(
      guestSession,
      { type: 'CALL_WAITER', details: 'طلب حضور الويتر' },
      context
    );

    expect(result.alreadyOpen).toBe(true);
    expect(openDuplicate.repeatCount).toBe(2);
    expect(openDuplicate.lastRepeatedAt).toBeInstanceOf(Date);
    expect(openDuplicate.save).toHaveBeenCalledTimes(1);
    expect(context.outboxModel.create).toHaveBeenCalledTimes(1);
    const outboxEvent = context.outboxModel.create.mock.calls[0][0][0];
    expect(outboxEvent.eventType).toBe('table-service.repeated');
    expect(outboxEvent.payloadSafe.repeatCount).toBe(2);
  });

  it('TSV-F13: getGuestActiveServices returns active OPEN/IN_PROGRESS requests for the guest session', async () => {
    const guestSession = { _id: id(), tableId: id(), tableNumber: 4, status: 'ACTIVE' };
    const rows = [
      {
        _id: id(),
        tableId: guestSession.tableId,
        tableNumberSnapshot: 4,
        type: 'WATER_REQUEST',
        requestedQuantity: 3,
        status: 'OPEN',
        repeatCount: 0,
        version: 1,
        requestedAt: new Date('2026-11-13T00:05:00Z')
      }
    ];
    const tableServiceModels = {
      TableServiceRequest: {
        find: vi.fn(() => ({
          sort: () => ({
            lean: async () => rows
          })
        }))
      }
    };

    const res = await getGuestActiveServices(guestSession, { tableServiceModels });
    expect(res.services).toHaveLength(1);
    expect(res.services[0].type).toBe('WATER_REQUEST');
    expect(res.services[0].requestedQuantity).toBe(3);
  });

  it('TSV-F14 & DTO: serviceRequestDto includes requestedQuantity, repeatCount, lastRepeatedAt, cancelledAt, cancelReason', () => {
    const now = new Date('2026-11-13T00:10:00Z');
    const dto = serviceRequestDto({
      _id: id(),
      tableId: id(),
      tableNumberSnapshot: 9,
      type: 'WATER_REQUEST',
      requestedQuantity: 4,
      repeatCount: 3,
      lastRepeatedAt: now,
      cancelledAt: now,
      cancelReason: 'تم الإلغاء',
      status: 'CANCELLED',
      requestedAt: now
    });

    expect(dto.requestedQuantity).toBe(4);
    expect(dto.repeatCount).toBe(3);
    expect(dto.lastRepeatedAt).toBe(now);
    expect(dto.cancelledAt).toBe(now);
    expect(dto.cancelReason).toBe('تم الإلغاء');
  });
});
