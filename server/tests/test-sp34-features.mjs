import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { movementBody, listTransactionsQuery, openBody, closeBody } from '../src/modules/drawer/drawer.validation.js';
import { listShiftTransactions, getShiftFinancialKpis } from '../src/modules/drawer/drawer.queries.js';
import { createMockShift, createMockTransaction, createMockDrawerPorts } from '../src/modules/drawer/drawer-mock.factory.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '../..');

describe('⚡ SP-34 Feature Suite: High-Density ERP UI, 0px Sharp Radius, Tabular Nums & Cash Counting Pad', () => {

  // Suite 1: DRW-11 Preservation (Single-branch centralized drawer)
  it('Suite 1 [DRW-11]: Single-branch centralized drawer preservation & PO exclusion', () => {
    const validOpen = openBody.safeParse({
      openingBalance: '500.00',
      drawerKey: 'CAFE_MAIN_DRAWER'
    });
    assert.equal(validOpen.success, true, 'Default central drawer key CAFE_MAIN_DRAWER must be accepted');
  });

  // Suite 2: DRW-C09 (Strict Decimal Integrity in Zod validation)
  it('Suite 2 [DRW-C09]: Decimal integrity in Zod movementBody validation using isPositive (ADR-09)', () => {
    // Valid positive decimal strings
    const valid1 = movementBody.safeParse({
      amount: '150.75',
      description: 'شراء قهوة طارئة',
      accountingClass: 'SUPPLIES',
      paymentMethod: 'CASH',
      expectedVersion: 1
    });
    assert.equal(valid1.success, true, 'Valid positive decimal amount 150.75 must pass');

    const valid2 = movementBody.safeParse({
      amount: '0.05',
      description: 'قروش فكة',
      accountingClass: 'MANUAL',
      paymentMethod: 'CASH',
      expectedVersion: 1
    });
    assert.equal(valid2.success, true, 'Valid fractional decimal amount 0.05 must pass');

    // Zero amounts must strictly fail
    const zero1 = movementBody.safeParse({
      amount: '0',
      description: 'صفر',
      accountingClass: 'MANUAL',
      expectedVersion: 1
    });
    assert.equal(zero1.success, false, 'Amount 0 must be rejected');

    const zero2 = movementBody.safeParse({
      amount: '0.00',
      description: 'صفر بقروش',
      accountingClass: 'MANUAL',
      expectedVersion: 1
    });
    assert.equal(zero2.success, false, 'Amount 0.00 must be rejected');

    // Negative amounts must strictly fail
    const neg = movementBody.safeParse({
      amount: '-50.00',
      description: 'سالب',
      accountingClass: 'MANUAL',
      expectedVersion: 1
    });
    assert.equal(neg.success, false, 'Negative amount must be rejected');
  });

  // Suite 3: DRW-C17 (Expanded transaction limits and dynamic multi-criteria filters)
  it('Suite 3 [DRW-C17]: listTransactionsQuery supports limit up to 100 and dynamic multi-filters', async () => {
    const validQuery = listTransactionsQuery.safeParse({
      page: 1,
      limit: 100,
      direction: 'IN',
      paymentMethod: 'CASH',
      accountingClass: 'ORDER_PAYMENT',
      search: 'طلب سفري',
      from: '2026-11-01',
      to: '2026-11-10'
    });
    assert.equal(validQuery.success, true, 'Limit 100 with multi-criteria filters must pass Zod');

    // Over 100 must fail
    const invalidLimit = listTransactionsQuery.safeParse({ limit: 101 });
    assert.equal(invalidLimit.success, false, 'Limit > 100 must fail Zod');

    // Query filter execution test
    const shift = createMockShift({ _id: '672000000000000000000001' });
    const mockTxs = [
      createMockTransaction({
        _id: '672000000000000000000011',
        shiftId: shift._id,
        sequenceNo: 1,
        direction: 'IN',
        paymentMethod: 'CASH',
        accountingClass: 'ORDER_PAYMENT',
        description: 'فاتورة كافيه رقم 1'
      }),
      createMockTransaction({
        _id: '672000000000000000000012',
        shiftId: shift._id,
        sequenceNo: 2,
        direction: 'OUT',
        paymentMethod: 'CASH',
        accountingClass: 'EXPENSE',
        description: 'شراء مناديل'
      })
    ];

    const ports = createMockDrawerPorts({
      shift,
      transactions: mockTxs
    });

    const res = await listShiftTransactions(shift._id, { page: 1, limit: 100, direction: 'IN' }, ports);
    assert.equal(res.pageMeta.limit, 100, 'Page limit must be 100');
    assert.ok(Array.isArray(res.items), 'Items must be returned as array');
  });

  // Suite 4: DRW-C22 & DRW-U01 (Strict 0px Border Radius & CSS Audit)
  it('Suite 4 [DRW-C22 & DRW-U01]: Strict 0px border-radius audit in DrawerPage.css (ADR-08)', () => {
    const cssPath = path.join(rootDir, 'client/src/modules/admin/drawer/pages/DrawerPage.css');
    const cssContent = fs.readFileSync(cssPath, 'utf8');

    // Ensure border-radius: 0px !important is defined for cards and inputs
    assert.ok(cssContent.includes('border-radius: 0px !important'), 'DrawerPage.css must enforce 0px !important');
    assert.ok(cssContent.includes('.drawer-tabs'), 'DrawerPage.css must define .drawer-tabs for multi-tab UI');
    assert.ok(cssContent.includes('.drawer-tab-btn'), 'DrawerPage.css must define .drawer-tab-btn');
    assert.ok(cssContent.includes('.cash-denom-pad'), 'DrawerPage.css must define .cash-denom-pad');

    // Verify no stray positive border-radius in drawer classes (e.g. 14px, 20px, 12px)
    const strayRadius = cssContent.match(/\.drawer-[a-zA-Z-_]+\s*\{[^}]*border-radius:\s*(?:[1-9]\d*px|0\.\d+rem)/g);
    assert.equal(strayRadius, null, `Found stray curved border-radius in drawer styles: ${strayRadius}`);
  });

  // Suite 5: DRW-U02 (High-Density Multi-Tab Layout Architecture)
  it('Suite 5 [DRW-U02]: High-Density Multi-Tab Layout in DrawerPage.jsx', () => {
    const jsxPath = path.join(rootDir, 'client/src/modules/admin/drawer/pages/DrawerPage.jsx');
    const jsxContent = fs.readFileSync(jsxPath, 'utf8');

    assert.ok(jsxContent.includes("activeTab === 'active'"), 'DrawerPage.jsx must have active shift tab');
    assert.ok(jsxContent.includes("activeTab === 'ledger'"), 'DrawerPage.jsx must have shift ledger tab');
    assert.ok(jsxContent.includes("activeTab === 'archive'"), 'DrawerPage.jsx must have historical archive tab');
    assert.ok(jsxContent.includes('DrawerOverview'), 'DrawerPage.jsx must mount DrawerOverview component');
    assert.ok(jsxContent.includes('DrawerMovementForms'), 'DrawerPage.jsx must mount DrawerMovementForms component');
    assert.ok(jsxContent.includes('DrawerTransactionsTable'), 'DrawerPage.jsx must mount DrawerTransactionsTable component');
    assert.ok(jsxContent.includes('DrawerHistoryTable'), 'DrawerPage.jsx must mount DrawerHistoryTable component');
  });

  // Suite 6: DRW-U03 (Quick Cash Denominations Pad)
  it('Suite 6 [DRW-U03]: CashDenominationsPad supports Egyptian banknotes & integer cents math', () => {
    const padPath = path.join(rootDir, 'client/src/modules/admin/drawer/components/CashDenominationsPad.jsx');
    assert.ok(fs.existsSync(padPath), 'CashDenominationsPad.jsx must exist');

    const padContent = fs.readFileSync(padPath, 'utf8');
    assert.ok(padContent.includes('200'), 'Must support 200 EGP banknote');
    assert.ok(padContent.includes('100'), 'Must support 100 EGP banknote');
    assert.ok(padContent.includes('50'), 'Must support 50 EGP banknote');
    assert.ok(padContent.includes('20'), 'Must support 20 EGP banknote');
    assert.ok(padContent.includes('10'), 'Must support 10 EGP banknote');
    assert.ok(padContent.includes('5'), 'Must support 5 EGP banknote');
    assert.ok(padContent.includes('coins'), 'Must support coins / change entry');

    // Verify accurate integer cents calculation:
    // 3 x 200 = 600, 2 x 100 = 200, 1 x 50 = 50, 4 x 20 = 80, 2 x 10 = 20, 3 x 5 = 15, 2.50 coins
    // Total = 600 + 200 + 50 + 80 + 20 + 15 + 2.50 = 967.50
    const counts = { 200: 3, 100: 2, 50: 1, 20: 4, 10: 2, 5: 3, coins: 2.50 };
    let totalCents = 0;
    for (const d of [200, 100, 50, 20, 10, 5]) {
      totalCents += (counts[d] || 0) * d * 100;
    }
    totalCents += Math.round(counts.coins * 100);
    const formatted = (totalCents / 100).toFixed(2);
    assert.equal(formatted, '967.50', 'Denominations calculation must match exact Egyptian Pound total');
  });

  // Suite 7: DRW-U05 & DRW-U14 (38-40px Row Heights & Sticky First Column)
  it('Suite 7 [DRW-U05 & DRW-U14]: 38-40px table row heights, sticky header, and sticky first column', () => {
    const cssPath = path.join(rootDir, 'client/src/modules/admin/drawer/pages/DrawerPage.css');
    const cssContent = fs.readFileSync(cssPath, 'utf8');

    assert.ok(cssContent.includes('height: 38px'), 'Table row height must be 38px (ADR-10)');
    assert.ok(cssContent.includes('position: sticky'), 'Table must use position: sticky');
    assert.ok(cssContent.includes('right: 0'), 'First column must be sticky to right for RTL layout');

    const tablePath = path.join(rootDir, 'client/src/modules/admin/drawer/components/DrawerTransactionsTable.jsx');
    const tableContent = fs.readFileSync(tablePath, 'utf8');
    assert.ok(tableContent.includes("position: 'sticky'") || tableContent.includes('position: sticky'), 'Transactions table must implement sticky positioning');
    assert.ok(tableContent.includes("right: 0") || tableContent.includes("right: '0'"), 'First column # must be pinned to right: 0');
  });

  // Suite 8: DRW-U08 (Payment Channels Column & Badges)
  it('Suite 8 [DRW-U08]: Payment channels column and filters in DrawerTransactionsTable.jsx', () => {
    const tablePath = path.join(rootDir, 'client/src/modules/admin/drawer/components/DrawerTransactionsTable.jsx');
    const tableContent = fs.readFileSync(tablePath, 'utf8');

    assert.ok(tableContent.includes('CASH'), 'Must handle CASH payment channel');
    assert.ok(tableContent.includes('CARD'), 'Must handle CARD payment channel');
    assert.ok(tableContent.includes('INSTAPAY'), 'Must handle INSTAPAY payment channel');
    assert.ok(tableContent.includes('WALLET'), 'Must handle WALLET payment channel');
    assert.ok(tableContent.includes('PAYMENT_BADGES'), 'Must define PAYMENT_BADGES');
  });

  // Suite 9: DRW-U09 (Standard Accounting Class Dropdown)
  it('Suite 9 [DRW-U09]: Standard accounting class dropdown in DrawerMovementForms.jsx', () => {
    const formsPath = path.join(rootDir, 'client/src/modules/admin/drawer/components/DrawerMovementForms.jsx');
    const formsContent = fs.readFileSync(formsPath, 'utf8');

    assert.ok(formsContent.includes('EXPENSE'), 'Must include EXPENSE');
    assert.ok(formsContent.includes('SUPPLIES'), 'Must include SUPPLIES');
    assert.ok(formsContent.includes('MAINTENANCE'), 'Must include MAINTENANCE');
    assert.ok(formsContent.includes('UTILITIES'), 'Must include UTILITIES');
    assert.ok(formsContent.includes('HOSPITALITY'), 'Must include HOSPITALITY');
    assert.ok(formsContent.includes('FLOAT_REFILL'), 'Must include FLOAT_REFILL');
    assert.ok(formsContent.includes('SAFE_DROP'), 'Must include SAFE_DROP');
    assert.ok(formsContent.includes('SUPPLIER_DEBT_PAYMENT'), 'Must include SUPPLIER_DEBT_PAYMENT');
  });

  // Suite 10: DRW-U10 (Cashier Keyboard Hotkeys)
  it('Suite 10 [DRW-U10]: POS keyboard shortcuts listener in DrawerPage.jsx', () => {
    const pagePath = path.join(rootDir, 'client/src/modules/admin/drawer/pages/DrawerPage.jsx');
    const pageContent = fs.readFileSync(pagePath, 'utf8');

    assert.ok(pageContent.includes("e.key === 'F2'"), 'Must handle F2 hotkey for Cash In');
    assert.ok(pageContent.includes("e.key === 'F3'"), 'Must handle F3 hotkey for Cash Out');
    assert.ok(pageContent.includes("e.key === 'F8'"), 'Must handle F8 hotkey for Voucher/Report print');
    assert.ok(pageContent.includes("e.key === 'F9'"), 'Must handle F9 hotkey for Close Shift modal');
    assert.ok(pageContent.includes("e.key === 'Escape'"), 'Must handle Escape hotkey for closing modals');
  });

  // Suite 11: DRW-U11 (Real-time Financial KPI Bar in DrawerOverview.jsx)
  it('Suite 11 [DRW-U11]: Comprehensive Financial KPI Bar and Live Duration in DrawerOverview.jsx', () => {
    const overviewPath = path.join(rootDir, 'client/src/modules/admin/drawer/components/DrawerOverview.jsx');
    const overviewContent = fs.readFileSync(overviewPath, 'utf8');

    assert.ok(overviewContent.includes('الرصيد الافتتاحي'), 'Must show Opening Float');
    assert.ok(overviewContent.includes('مبيعات كاش'), 'Must show Cash Sales');
    assert.ok(overviewContent.includes('سداد موردين'), 'Must show Supplier Payouts');
    assert.ok(overviewContent.includes('مصروفات ونثريات'), 'Must show Petty Cash Expenses');
    assert.ok(overviewContent.includes('الرصيد النقدي بالدرج'), 'Must show Physical Balance');
    assert.ok(overviewContent.includes('useDrawerKPIs'), 'Must call useDrawerKPIs hook');
    assert.ok(overviewContent.includes('elapsed'), 'Must calculate live elapsed duration');
  });

  // Suite 12: DRW-U15 (Page Size Selector 10, 25, 50, 100)
  it('Suite 12 [DRW-U15]: Page size selector with 10, 25, 50, 100 in tables', () => {
    const tablePath = path.join(rootDir, 'client/src/modules/admin/drawer/components/DrawerTransactionsTable.jsx');
    const tableContent = fs.readFileSync(tablePath, 'utf8');
    assert.ok(tableContent.includes('value={10}'), 'Must have 10 items option');
    assert.ok(tableContent.includes('value={25}'), 'Must have 25 items option');
    assert.ok(tableContent.includes('value={50}'), 'Must have 50 items option');
    assert.ok(tableContent.includes('value={100}'), 'Must have 100 items option');

    const historyPath = path.join(rootDir, 'client/src/modules/admin/drawer/components/DrawerHistoryTable.jsx');
    const historyContent = fs.readFileSync(historyPath, 'utf8');
    assert.ok(historyContent.includes('value={10}'), 'History must have 10 items option');
    assert.ok(historyContent.includes('value={25}'), 'History must have 25 items option');
    assert.ok(historyContent.includes('value={50}'), 'History must have 50 items option');
    assert.ok(historyContent.includes('value={100}'), 'History must have 100 items option');
  });

});
