import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '../..');

console.log('🧪 Starting Sprint 20 (SP-20) Automated Test Suite: Header Bar & Fast Attendance/Shift Shortcuts...\n');

// =========================================================================
// Suite 1: Auth Store Atomic Attendance Action (HSB-F02)
// =========================================================================
console.log('▶ Suite 1: Auth Store Atomic Attendance Action (HSB-F02)');
{
  const authStorePath = resolve(rootDir, 'client/src/store/authStore.js');
  const authStoreCode = readFileSync(authStorePath, 'utf-8');

  assert(
    authStoreCode.includes('setCurrentAttendance:'),
    'authStore.js must define atomic setCurrentAttendance action'
  );
  assert(
    authStoreCode.includes('set({ currentAttendance })') || authStoreCode.includes('set({ currentAttendance:'),
    'setCurrentAttendance must atomically set currentAttendance without mutating the whole session'
  );

  console.log('  ✔ authStore provides dedicated atomic setCurrentAttendance action');
}

// =========================================================================
// Suite 2: Elimination of window.confirm and window.alert in UserMenu (HSB-F03)
// =========================================================================
console.log('\n▶ Suite 2: Elimination of window.confirm and window.alert in UserMenu (HSB-F03)');
{
  const userMenuPath = resolve(rootDir, 'client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx');
  const userMenuCode = readFileSync(userMenuPath, 'utf-8');

  assert(
    !/\bwindow\.confirm\s*\(/.test(userMenuCode),
    'UserMenu.jsx must NOT call native blocking window.confirm'
  );
  assert(
    !/\bwindow\.alert\s*\(/.test(userMenuCode),
    'UserMenu.jsx must NOT call native blocking window.alert'
  );
  assert(
    userMenuCode.includes('AttendanceConfirmModal'),
    'UserMenu.jsx must use sovereign ERP AttendanceConfirmModal'
  );

  const modalPath = resolve(rootDir, 'client/src/layouts/AdminLayout/components/Header/components/AttendanceConfirmModal.jsx');
  const modalCode = readFileSync(modalPath, 'utf-8');
  assert(
    modalCode.includes('createPortal'),
    'AttendanceConfirmModal must use createPortal for clean stacking context'
  );
  assert(
    modalCode.includes('attendance-modal-dialog'),
    'AttendanceConfirmModal must render accessible dialog markup'
  );

  console.log('  ✔ window.confirm and window.alert eliminated in favor of non-blocking AttendanceConfirmModal');
}

// =========================================================================
// Suite 3: Auto-Dismissing Attendance and Device Alerts (HSB-F15)
// =========================================================================
console.log('\n▶ Suite 3: Auto-Dismissing Attendance and Device Alerts (HSB-F15)');
{
  const userMenuPath = resolve(rootDir, 'client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx');
  const userMenuCode = readFileSync(userMenuPath, 'utf-8');

  assert(
    userMenuCode.includes('dismissTimerRef') && userMenuCode.includes('clearTimeout'),
    'UserMenu.jsx must manage dismissTimerRef and clean up timers'
  );
  assert(
    userMenuCode.includes('setTimeout') && userMenuCode.includes('4000'),
    'UserMenu.jsx must automatically dismiss messages after 4000ms'
  );

  const headerPath = resolve(rootDir, 'client/src/layouts/AdminLayout/components/Header/Header.jsx');
  const headerCode = readFileSync(headerPath, 'utf-8');

  assert(
    headerCode.includes('alertDismissTimerRef') || headerCode.includes('setTimeout'),
    'Header.jsx must include auto-dismiss timer logic for device approval alerts'
  );

  console.log('  ✔ Auto-dismiss timers (4000ms) with proper unmount cleanup verified');
}

// =========================================================================
// Suite 4: Role Localization & Display Guard (HSB-F16, HSB-C20)
// =========================================================================
console.log('\n▶ Suite 4: Role Localization & Display Guard (HSB-F16, HSB-C20)');
{
  const roleLabelsPath = resolve(rootDir, 'client/src/layouts/AdminLayout/components/Header/utils/roleLabels.js');
  const { getRoleDisplayName, ROLE_LABELS_AR } = await import(`file://${roleLabelsPath.replace(/\\/g, '/')}`);

  assert.equal(ROLE_LABELS_AR.admin, 'مدير النظام', 'Admin role must translate to مدير النظام');
  assert.equal(ROLE_LABELS_AR.cashier, 'كاشير', 'Cashier role must translate to كاشير');
  assert.equal(ROLE_LABELS_AR.waiter, 'ويتر / صالة', 'Waiter role must translate to ويتر / صالة');

  // Test defensive null safety
  assert.equal(getRoleDisplayName(null), 'موظف', 'null role must fallback to موظف');
  assert.equal(getRoleDisplayName(undefined), 'موظف', 'undefined role must fallback to موظف');
  assert.equal(getRoleDisplayName(''), 'موظف', 'empty string role must fallback to موظف');
  assert.equal(getRoleDisplayName({}), 'موظف', 'empty object role must fallback to موظف');

  // Test standard string names
  assert.equal(getRoleDisplayName('admin'), 'مدير النظام');
  assert.equal(getRoleDisplayName('Admin'), 'مدير النظام');
  assert.equal(getRoleDisplayName('ADMIN'), 'مدير النظام');
  assert.equal(getRoleDisplayName('Cashier'), 'كاشير');
  assert.equal(getRoleDisplayName('barista'), 'باريستا');
  assert.equal(getRoleDisplayName('kitchen'), 'المطبخ / إعداد');

  // Test object with name or nameAr
  assert.equal(getRoleDisplayName({ name: 'Admin' }), 'مدير النظام');
  assert.equal(getRoleDisplayName({ name: 'SpecialRole', nameAr: 'مسؤول المشتريات' }), 'مسؤول المشتريات');

  // Verify re-export in role.js
  const rolePermissionsPath = resolve(rootDir, 'client/src/modules/auth/permissions/role.js');
  const rolePermissionsCode = readFileSync(rolePermissionsPath, 'utf-8');
  assert(
    rolePermissionsCode.includes('getRoleDisplayName'),
    'role.js must re-export getRoleDisplayName'
  );

  console.log('  ✔ Role localization mapping and defensive fallbacks verified');
}

// =========================================================================
// Suite 5: Zero-CLS Layout Structure & LiveClock (HSB-F17, HSB-C19)
// =========================================================================
console.log('\n▶ Suite 5: Zero-CLS Layout Structure & LiveClock (HSB-F17, HSB-C19)');
{
  const headerPath = resolve(rootDir, 'client/src/layouts/AdminLayout/components/Header/Header.jsx');
  const headerCode = readFileSync(headerPath, 'utf-8');

  assert(
    headerCode.includes('header__title-container'),
    'Header.jsx must wrap title in structured header__title-container'
  );
  assert(
    headerCode.includes('header__clock-container'),
    'Header.jsx must wrap LiveClock in anchored header__clock-container'
  );

  const liveClockPath = resolve(rootDir, 'client/src/layouts/AdminLayout/components/Header/components/LiveClock.jsx');
  const liveClockCode = readFileSync(liveClockPath, 'utf-8');
  assert(
    liveClockCode.includes('LiveClockView'),
    'LiveClock.jsx must export pure LiveClockView presenter'
  );
  assert(
    liveClockCode.includes('--:--'),
    'LiveClockView must provide safe fallback defaults for time'
  );

  console.log('  ✔ Zero-CLS structured title and clock containers verified');
}

// =========================================================================
// Suite 6: RTL Single Source of Truth & Baseline Unification (HSB-U01, HSB-U02, HSB-U06)
// =========================================================================
console.log('\n▶ Suite 6: RTL Single Source of Truth & Baseline Unification (HSB-U01, HSB-U02, HSB-U06)');
{
  const headerCssPath = resolve(rootDir, 'client/src/layouts/AdminLayout/components/Header/Header.css');
  const headerCss = readFileSync(headerCssPath, 'utf-8');

  // HSB-U01: No direction: ltr anywhere in Header.css
  assert(
    !headerCss.includes('direction: ltr') && !headerCss.includes('direction:ltr'),
    'Header.css must NOT have direction: ltr anywhere'
  );
  assert(
    headerCss.includes('direction: rtl'),
    'Header.css must enforce direction: rtl'
  );

  // HSB-U02: No space-evenly
  assert(
    !/\bjustify-content\s*:\s*space-evenly\b/.test(headerCss),
    'Header.css must NOT use justify-content: space-evenly (causes scattered layout)'
  );
  assert(
    headerCss.includes('justify-content: space-between'),
    'Header.css must use justify-content: space-between for anchored zones'
  );

  // HSB-U06 & ADR-08: 38px baseline height & sharp 0px corners
  assert(
    headerCss.includes('38px'),
    'Header.css must enforce 38px standard baseline height'
  );
  assert(
    headerCss.includes('border-radius: 0px'),
    'Header.css must enforce ADR-08 border-radius: 0px'
  );
  assert(
    !headerCss.includes('border-radius: 50%') && !headerCss.includes('border-radius: 12px'),
    'Header.css must NOT have rounded button radii (50% or 12px)'
  );

  console.log('  ✔ RTL Single Source of Truth, space-between, and 38px sharp 0px baseline verified');
}

// =========================================================================
// Suite 7: Context-Driven Page Title Override (HSB-C12)
// =========================================================================
console.log('\n▶ Suite 7: Context-Driven Page Title Override (HSB-C12)');
{
  const shellContextPath = resolve(rootDir, 'client/src/layouts/AdminLayout/context/LayoutShellContext.jsx');
  const shellContextCode = readFileSync(shellContextPath, 'utf-8');

  assert(
    shellContextCode.includes('headerTitleOverride'),
    'LayoutShellContext must define headerTitleOverride'
  );
  assert(
    shellContextCode.includes('setHeaderTitleOverride'),
    'LayoutShellContext must define setHeaderTitleOverride'
  );

  const layoutAdminPath = resolve(rootDir, 'client/src/layouts/AdminLayout/LayoutAdmin.jsx');
  const layoutAdminCode = readFileSync(layoutAdminPath, 'utf-8');

  assert(
    layoutAdminCode.includes('headerTitleOverride') && layoutAdminCode.includes('setHeaderTitleOverride'),
    'LayoutAdmin.jsx must provide headerTitleOverride state in context'
  );

  const headerPath = resolve(rootDir, 'client/src/layouts/AdminLayout/components/Header/Header.jsx');
  const headerCode = readFileSync(headerPath, 'utf-8');

  assert(
    headerCode.includes('LayoutShellContext') && headerCode.includes('headerTitleOverride'),
    'Header.jsx must consume headerTitleOverride from LayoutShellContext'
  );

  console.log('  ✔ Clean context-driven page title override verified');
}

console.log('\n🎉 ALL SPRINT 20 (SP-20) VERIFICATION TESTS PASSED SUCCESSFULLY! (100%)\n');
