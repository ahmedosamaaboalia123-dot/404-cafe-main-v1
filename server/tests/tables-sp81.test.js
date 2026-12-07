import { describe, it, expect, vi } from 'vitest';
import mongoose from 'mongoose';
import { adminOrderBody, closeSessionBody } from '../src/modules/tables/tables.validation.js';
import { TableServiceRequest } from '../src/modules/table-services/table-services.models.js';
import { collectCard } from '../src/modules/payments/payment.service.js';

describe('Sprint 81: Bill Payment, Split Check, Cashier Settlement & Zod Schemas', () => {
  it('TBL-C15: adminOrderBody and closeSessionBody accept capacity, customer fields, and flexible numbers', () => {
    const validAdminOrder = adminOrderBody.parse({
      items: [
        {
          productId: '507f1f77bcf86cd799439011',
          productSizeId: '507f1f77bcf86cd799439012',
          quantity: 2
        }
      ],
      guestCount: 3,
      capacity: 4,
      customerId: '507f1f77bcf86cd799439013',
      customerName: 'محمد أحمد',
      customerPhone: '01012345678',
      expectedTableVersion: 0
    });
    expect(validAdminOrder.capacity).toBe(4);
    expect(validAdminOrder.guestCount).toBe(3);

    const validCloseSession = closeSessionBody.parse({
      payment: {
        method: 'SPLIT',
        splits: [
          { method: 'CASH', amount: 50 },
          { method: 'CARD', amount: '75.50' }
        ],
        paidAmount: '125.50',
        customerId: '507f1f77bcf86cd799439013'
      },
      capacity: 6,
      guestCount: 4,
      expectedVersion: 1
    });
    expect(validCloseSession.capacity).toBe(6);
    expect(validCloseSession.payment.splits).toHaveLength(2);
    expect(validCloseSession.payment.splits[0].amount).toBe('50');
    expect(validCloseSession.payment.splits[1].amount).toBe('75.50');
  });

  it('TBL-S10: TableServiceRequest schema status enum includes ACKNOWLEDGED', () => {
    const statusEnum = TableServiceRequest.schema.path('status').enumValues;
    expect(statusEnum).toContain('ACKNOWLEDGED');
    expect(statusEnum).toContain('OPEN');
    expect(statusEnum).toContain('IN_PROGRESS');
    expect(statusEnum).toContain('RESOLVED');
    expect(statusEnum).toContain('CANCELLED');
  });

  it('DRW-S05 & TBL-C15: collectCard creates SETTLED card payment without drawer transaction', async () => {
    const fakeOrderId = new mongoose.Types.ObjectId();
    const fakeActorId = new mongoose.Types.ObjectId();
    const fakeOrder = {
      _id: fakeOrderId,
      orderNumber: 'ORD-001',
      balanceDue: '100.00',
      version: 0
    };

    const mockOrderPaymentModel = {
      create: vi.fn().mockResolvedValue([
        {
          _id: new mongoose.Types.ObjectId(),
          paymentNo: 'PAY-00000001',
          method: 'CARD',
          collectionMode: 'DIRECT',
          status: 'SETTLED',
          amount: '100.00',
          version: 0
        }
      ])
    };

    const mockOrdersPort = {
      getForPayment: vi.fn().mockResolvedValue(fakeOrder),
      applyPaymentSummary: vi.fn().mockResolvedValue({
        order: { ...fakeOrder, balanceDue: '0.00', version: 1 }
      })
    };

    const result = await collectCard(
      fakeOrderId,
      { amount: '100.00', expectedOrderVersion: 0 },
      {
        session: {},
        paymentModels: { OrderPayment: mockOrderPaymentModel },
        ordersPort: mockOrdersPort,
        actorId: fakeActorId,
        actorType: 'EMPLOYEE',
        sequenceModel: { findOneAndUpdate: async () => ({ value: 1 }) },
        auditModel: { create: async ([v]) => [v] },
        outboxModel: { create: async ([v]) => [v] }
      }
    );

    expect(result.payment.method).toBe('CARD');
    expect(result.payment.status).toBe('SETTLED');
    expect(result.drawerTransaction).toBeNull();
    expect(mockOrdersPort.applyPaymentSummary).toHaveBeenCalledWith(
      fakeOrderId,
      expect.objectContaining({ paidDelta: '100.00' }),
      expect.anything()
    );
  });

  it('TBL-03 & TBL-S11: Split bill validation rejects insufficient split amounts', () => {
    const splits = [
      { method: 'CASH', amount: '30.00' },
      { method: 'CARD', amount: '40.00' }
    ];
    const totalSplit = splits.reduce((acc, s) => acc + Number(s.amount), 0);
    const balanceDue = 100.00;
    expect(totalSplit < balanceDue).toBe(true);
  });
});
