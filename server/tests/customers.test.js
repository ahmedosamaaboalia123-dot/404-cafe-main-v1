import { describe, expect, it, vi } from 'vitest';
import { normalizePhone } from '../src/shared/utils/normalize-phone.js';
import { createBody, templateUpdateBody, updateBody } from '../src/modules/customers/customer.validation.js';
import {
  createCustomer,
  updateCustomerProfile,
  upsertCustomerForOrder
} from '../src/modules/customers/customer.service.js';
import {
  renderMarketingTemplate,
  updateMarketingTemplate
} from '../src/modules/customers/marketing.service.js';

vi.mock('../src/platform/database/transaction.js', () => ({
  runInTransaction: async (fn) => fn({ session: null })
}));

vi.mock('../src/platform/database/sequence.js', () => ({
  nextSequence: async () => 1
}));

vi.mock('../src/platform/audit/audit-writer.js', () => ({
  writeAudit: async () => {}
}));

vi.mock('../src/platform/events/outbox-writer.js', () => ({
  enqueueDomainEvent: async () => {}
}));

describe('Customers Module - Phone Normalization & Validation (CUST-07, CUST-15)', () => {
  it('normalizes 0020, +20, 20, 010, and Arabic-Indic digits consistently', () => {
    expect(normalizePhone('00201012345678')).toBe('+201012345678');
    expect(normalizePhone('+201012345678')).toBe('+201012345678');
    expect(normalizePhone('201012345678')).toBe('+201012345678');
    expect(normalizePhone('01012345678')).toBe('+201012345678');
    expect(normalizePhone('٠١٠١٢٣٤٥٦٧٨')).toBe('+201012345678');
    expect(normalizePhone('002001012345678')).toBe('+201012345678');
  });

  it('returns empty string for non-numeric or incomplete phone inputs', () => {
    expect(normalizePhone('+')).toBe('');
    expect(normalizePhone('00')).toBe('');
    expect(normalizePhone('0020')).toBe('');
    expect(normalizePhone('abcdefg')).toBe('');
  });

  it('rejects non-numeric phone in createBody and allows optional phone in updateBody', () => {
    const bad = createBody.safeParse({ name: 'أحمد', phone: '+++++++' });
    expect(bad.success).toBe(false);

    const goodUpdate = updateBody.safeParse({ phone: '01012345678', expectedVersion: 0 });
    expect(goodUpdate.success).toBe(true);
  });
});

describe('Customers Module - Service Logic (CUST-13, CUST-C04, CUST-14, CUST-C14)', () => {
  it('does not overwrite existing master customer name on newer order (CUST-13)', async () => {
    const existing = {
      _id: 'c1',
      name: 'أحمد محمد',
      normalizedName: 'احمد محمد',
      phoneNormalized: '+201012345678',
      orderCount: 1,
      lifetimeValue: '100',
      lastOrderAt: new Date('2026-01-01'),
      lastProfileOrderAt: new Date('2026-01-01'),
      save: vi.fn().mockResolvedValue(true)
    };
    const Customer = {
      findOne: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(existing) })
    };

    const result = await upsertCustomerForOrder(
      { name: 'مستلم عابر', phone: '01012345678', address: 'شارع النيل' },
      { orderTotal: '50', orderCreatedAt: new Date('2026-01-02') },
      { customerModels: { Customer } }
    );

    expect(result.name).toBe('أحمد محمد');
    expect(result.address).toBe('شارع النيل');
    expect(result.orderCount).toBe(2);
  });

  it('maps MongoDB 11000 duplicate key error to 409 CUSTOMER_PHONE_EXISTS in createCustomer (CUST-C04)', async () => {
    const dupErr = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
    const Customer = {
      findOne: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(null) }),
      create: vi.fn().mockRejectedValue(dupErr)
    };

    await expect(
      createCustomer({ name: 'سارة', phone: '01012345678' }, { customerModels: { Customer } })
    ).rejects.toMatchObject({ code: 'CUSTOMER_PHONE_EXISTS', status: 409 });
  });

  it('auto-merges profiles when updating phone to an already registered number (CUST-C14)', async () => {
    const source = {
      _id: 'c1',
      name: 'عميل 1',
      phoneNormalized: '+201011111111',
      orderCount: 2,
      completedOrderCount: 1,
      lifetimeValue: '150',
      socialLinks: ['https://fb.com/1'],
      save: vi.fn()
    };
    const target = {
      _id: 'c2',
      name: 'عميل 2',
      phoneNormalized: '+201022222222',
      orderCount: 3,
      completedOrderCount: 2,
      lifetimeValue: '250',
      socialLinks: ['https://ig.com/2'],
      save: vi.fn().mockResolvedValue(true)
    };
    const Customer = {
      findOne: vi
        .fn()
        .mockReturnValueOnce({ session: vi.fn().mockResolvedValue(source) })
        .mockReturnValueOnce({ session: vi.fn().mockResolvedValue(target) }),
      deleteOne: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue({ deletedCount: 1 }) })
    };

    const merged = await updateCustomerProfile(
      'c1',
      { phone: '01022222222', expectedVersion: 0 },
      { customerModels: { Customer } }
    );

    expect(merged._id).toBe('c2');
    expect(merged.orderCount).toBe(5);
    expect(merged.completedOrderCount).toBe(3);
    expect(Customer.deleteOne).toHaveBeenCalledWith({ _id: 'c1' });
  });
});

describe('Customers Module - Marketing Templates (CUST-09, CUST-C09)', () => {
  it('interpolates name, phone, orderCount, and lifetimeValue variables', () => {
    const text = 'أهلاً {{name}}، لديك {{orderCount}} طلبات بإجمالي {{lifetimeValue}} ج.م ({{phone}})';
    const rendered = renderMarketingTemplate(text, {
      name: 'محمد',
      phone: '01012345678',
      orderCount: 4,
      lifetimeValue: '320'
    });
    expect(rendered).toBe('أهلاً محمد، لديك 4 طلبات بإجمالي 320 ج.م (01012345678)');
  });

  it('updates and deactivates marketing template (CUST-C09)', async () => {
    const template = {
      _id: 't1',
      name: 'عرض قديم',
      greeting: 'مرحباً',
      body: 'خصم',
      active: true,
      save: vi.fn().mockResolvedValue(true)
    };
    const CustomerMarketingTemplate = {
      findById: vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(template) })
    };

    const parsed = templateUpdateBody.safeParse({ active: false, name: 'عرض محدث' });
    expect(parsed.success).toBe(true);

    const updated = await updateMarketingTemplate(
      't1',
      parsed.data,
      { customerModels: { CustomerMarketingTemplate } }
    );
    expect(updated.active).toBe(false);
    expect(updated.name).toBe('عرض محدث');
  });
});
