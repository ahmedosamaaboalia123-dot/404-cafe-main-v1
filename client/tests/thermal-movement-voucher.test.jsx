import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ThermalMovementVoucher from '@/modules/admin/drawer/components/ThermalMovementVoucher';

let printed = '';

beforeEach(() => {
  const root = document.createElement('div');
  root.id = 'print-root';
  document.body.appendChild(root);
  window.print = vi.fn(() => {
    printed = root.textContent || '';
  });
});

afterEach(() => {
  document.getElementById('print-root')?.remove();
  document.body.classList.remove('is-printing-document');
  printed = '';
});

describe('thermal cash voucher printing', () => {
  it('prints the portalled voucher, not the hidden application shell', async () => {
    render(
      <ThermalMovementVoucher
        shift={{ shiftNo: 'SH-42' }}
        transaction={{
          direction: 'IN',
          sequenceNo: 7,
          amount: '125.50',
          description: 'تحصيل طلب ORD-42',
          recordedAt: '2026-11-24T10:00:00.000Z',
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /طباعة السند/ }));
    await waitFor(() => expect(window.print).toHaveBeenCalledOnce());
    expect(printed).toContain('تحصيل طلب ORD-42');
    expect(printed).toContain('VCH-42-0007');
    expect(printed).not.toContain('إغلاق');
  });
});
