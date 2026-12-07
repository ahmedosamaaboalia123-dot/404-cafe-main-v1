import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { resolveEventRooms, ADMIN_ROOM_PERMISSIONS } from '../src/modules/realtime/realtime.rooms.js';
import { normalizePhone, convertArabicIndicDigits } from '../src/shared/utils/normalize-phone.js';
import { createEntryBody, updateEntryBody, suppliersQuery, deleteSupplierBody } from '../src/modules/suppliers/supplier.validation.js';

test('SP-36 ISSUE-01: Realtime rooms map Supplier and SupplierAccount with admin:suppliers permission', () => {
  assert.equal(ADMIN_ROOM_PERMISSIONS['admin:suppliers'], 'suppliers.read');

  const supRooms = resolveEventRooms({
    aggregateType: 'Supplier',
    aggregateId: 'sup-101',
    payloadSafe: {}
  });
  assert.ok(supRooms.includes('admin:suppliers'));
  assert.ok(supRooms.includes('aggregate:Supplier:sup-101'));

  const accRooms = resolveEventRooms({
    aggregateType: 'SupplierAccount',
    aggregateId: 'acc-202',
    payloadSafe: { supplierId: 'sup-101' }
  });
  assert.ok(accRooms.includes('admin:suppliers'));
  assert.ok(accRooms.includes('aggregate:Supplier:sup-101'));
});

test('SP-36 ISSUE-02: Phone normalization converts Arabic digits and standardizes +20 / + format', () => {
  // Eastern Arabic-Indic digits conversion
  assert.equal(convertArabicIndicDigits('٠١٠١٢٣٤٥٦٧٨'), '01012345678');
  assert.equal(normalizePhone('٠١٠١٢٣٤٥٦٧٨'), '+201012345678');

  // Egyptian 11-digit leading 0
  assert.equal(normalizePhone('01012345678'), '+201012345678');
  assert.equal(normalizePhone('01155556666'), '+201155556666');

  // Leading 0020
  assert.equal(normalizePhone('00201012345678'), '+201012345678');

  // Formatted with spaces or dashes
  assert.equal(normalizePhone('+20 10 1234-5678'), '+201012345678');

  // International numbers
  assert.equal(normalizePhone('00966512345678'), '+966512345678');
  assert.equal(normalizePhone('+966 5 1234 5678'), '+966512345678');
});

test('SP-36 ISSUE-22: Validation blocks future dates beyond clock-skew tolerance', () => {
  const future = new Date();
  future.setDate(future.getDate() + 10);
  const futureStr = future.toISOString().slice(0, 10);

  const today = new Date().toISOString().slice(0, 10);

  // Valid today date
  const validRes = createEntryBody.safeParse({
    kind: 'DEBT',
    amount: '100.00',
    occurredOn: today,
    expectedAccountVersion: 0
  });
  assert.ok(validRes.success);

  // Rejected future date
  const invalidRes = createEntryBody.safeParse({
    kind: 'DEBT',
    amount: '100.00',
    occurredOn: futureStr,
    expectedAccountVersion: 0
  });
  assert.equal(invalidRes.success, false);
});

test('SP-36 ISSUE-14 & ISSUE-04: City filter allowed and reason is optional with default', () => {
  const queryRes = suppliersQuery.safeParse({
    city: 'الإسكندرية',
    status: 'ACTIVE',
    limit: 25,
    page: 1
  });
  assert.ok(queryRes.success);
  assert.equal(queryRes.data.city, 'الإسكندرية');
  assert.equal(queryRes.data.status, 'ACTIVE');

  // Optional reason with default in deleteSupplierBody
  const delRes = deleteSupplierBody.safeParse({ expectedVersion: 0 });
  assert.ok(delRes.success);
  assert.ok(delRes.data.reason.length > 0);
});
