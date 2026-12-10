import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { inspectCheckoutRecovery, inspectPublicOrderAction } from '../src/modules/customer-experience/checkout-recovery.js';
import { checkoutRecoveryBody } from '../src/modules/customer-experience/customer-experience.validation.js';

describe('G03 checkout status recovery', () => {
  const phone = '01012345678';
  const recoveryToken = randomUUID();
  const input = { phone, recoveryToken };
  it('binds recovery to exact public actor, fixed scope and secret key and returns no tokens', async () => {
    const operationModel = { findOne: vi.fn().mockResolvedValue({ status: 'COMPLETED', responsePayload: { data: { order: { publicOrderNumber: 'P-123' }, tracking: { orderActionToken: 'secret' } } } }) };
    expect(await inspectCheckoutRecovery(input, { operationModel })).toEqual({ status: 'COMPLETED', classification: 'CONFIRMED_COMPLETED', orderNumber: 'P-123' });
    expect(operationModel.findOne).toHaveBeenCalledWith({ actorId: 'public:' + createHash('sha256').update(phone).digest('hex'), scope: 'public-orders.create', key: recoveryToken }, null, { session: undefined });
  });
  it('never infers rollback from missing records or unproven failures', async () => {
    const operationModel = { findOne: vi.fn().mockResolvedValue(null) };
    expect(await inspectCheckoutRecovery(input, { operationModel })).toMatchObject({ status: 'UNKNOWN_OUTCOME' });
    operationModel.findOne.mockResolvedValue({ status: 'FAILED' });
    expect(await inspectCheckoutRecovery(input, { operationModel })).toMatchObject({ status: 'UNKNOWN_OUTCOME' });
    operationModel.findOne.mockResolvedValue({ status: 'FAILED', failureProof: 'TRANSACTION_ABORTED' });
    expect(await inspectCheckoutRecovery(input, { operationModel })).toEqual({ status: 'FAILED', classification: 'CONFIRMED_ROLLED_BACK' });
  });
  it('requires a random UUID-format capability and rejects injected actor/scope', () => {
    expect(checkoutRecoveryBody.safeParse(input).success).toBe(true);
    expect(checkoutRecoveryBody.safeParse({ ...input, recoveryToken: '12345' }).success).toBe(false);
    expect(checkoutRecoveryBody.safeParse({ ...input, actorId: 'admin' }).success).toBe(false);
  });
});

it('scopes public action recovery to the credential-authorized order and never returns payloads', async () => {
  const orderId = 'order-1';
  const recoveryToken = randomUUID();
  const operationModel = { findOne: vi.fn().mockResolvedValue({ status: 'COMPLETED', responsePayload: { private: 'never return' } }) };
  expect(await inspectPublicOrderAction({ orderId, scope: 'public-orders.append', recoveryToken }, { operationModel }))
    .toEqual({ status: 'COMPLETED', classification: 'CONFIRMED_COMPLETED' });
  expect(operationModel.findOne).toHaveBeenCalledWith({ actorId: 'public:' + createHash('sha256').update(orderId).digest('hex'), scope: 'public-orders.append', key: recoveryToken }, null, { session: undefined });
  expect(await inspectPublicOrderAction({ orderId, scope: 'payments.collect', recoveryToken }, { operationModel })).toMatchObject({ status: 'UNKNOWN_OUTCOME' });
  expect(operationModel.findOne).toHaveBeenCalledTimes(1);
});
