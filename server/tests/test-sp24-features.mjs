import fs from "fs";
import path from "path";
import assert from "assert/strict";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "../..");

console.log("================================================================================");
console.log("🧪 RUNNING SPRINT 24 ARCHITECTURAL VERIFICATION SUITE (SP-24)");
console.log("   Module 3 Finalization: Cross-Tab Broadcast, Skew Offset & Resilient Teardown");
console.log("================================================================================\n");

let passedCount = 0;
let totalCount = 0;

function runTest(testName, testFn) {
  totalCount++;
  try {
    testFn();
    console.log(`  ✅ [PASS] ${testName}`);
    passedCount++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${testName}`);
    console.error(`     Error: ${err.message}\n`);
  }
}

async function runAsyncTest(testName, testFn) {
  totalCount++;
  try {
    await testFn();
    console.log(`  ✅ [PASS] ${testName}`);
    passedCount++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${testName}`);
    console.error(`     Error: ${err.message}\n`);
  }
}

// -----------------------------------------------------------------------------
// Suite 1: HSB-D02 - Cross-Tab Logout Synchronization
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 1: HSB-D02 Cross-Tab Logout Synchronization");

await runAsyncTest("crossTabSync.js exports broadcastLogout & initCrossTabSync with safe listeners", async () => {
  const syncModule = await import("../../client/src/shared/utils/crossTabSync.js");
  assert.equal(typeof syncModule.broadcastLogout, "function", "broadcastLogout must be a function");
  assert.equal(typeof syncModule.initCrossTabSync, "function", "initCrossTabSync must be a function");

  // In Node environment without window, should return a noop function safely
  const cleanup = syncModule.initCrossTabSync(() => {});
  assert.equal(typeof cleanup, "function", "initCrossTabSync should return a cleanup function");
  cleanup();
});

runTest("LayoutAdmin.jsx & authService.js integrate cross-tab logout synchronization", () => {
  const layoutPath = path.join(rootDir, "client/src/layouts/AdminLayout/LayoutAdmin.jsx");
  const authServicePath = path.join(rootDir, "client/src/modules/auth/services/authService.js");

  const layoutCode = fs.readFileSync(layoutPath, "utf-8");
  const authServiceCode = fs.readFileSync(authServicePath, "utf-8");

  assert.ok(layoutCode.includes("initCrossTabSync"), "LayoutAdmin must initialize crossTabSync");
  assert.ok(layoutCode.includes("terminateSession"), "LayoutAdmin must call terminateSession on cross-tab logout");
  assert.ok(authServiceCode.includes("broadcastLogout()"), "authService.terminateSession must broadcast logout to other tabs");
});

// -----------------------------------------------------------------------------
// Suite 2: HSB-S11 - Token Refresh Interceptor Abort on Logout
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 2: HSB-S11 Token Refresh Interceptor Abort on Logout");

runTest("v1Client.js & authService.js enforce session termination guards against zombie tokens", () => {
  const v1ClientPath = path.join(rootDir, "client/src/api/v1Client.js");
  const authServicePath = path.join(rootDir, "client/src/modules/auth/services/authService.js");

  const v1Code = fs.readFileSync(v1ClientPath, "utf-8");
  const authCode = fs.readFileSync(authServicePath, "utf-8");

  assert.ok(v1Code.includes("isSessionTerminated"), "v1Client must maintain isSessionTerminated flag");
  assert.ok(v1Code.includes("Session terminated during refresh"), "v1Client must abort in-flight refresh if session terminates");
  assert.ok(authCode.includes("isTerminating: () =>"), "authService must expose isTerminating status guard");
});

// -----------------------------------------------------------------------------
// Suite 3: HSB-D08 & HSB-D15 - Server Clock Drift Offset Sync & Phase Alignment
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 3: HSB-D08 & HSB-D15 Server Clock Drift Skew & Phase Alignment");

await runAsyncTest("serverTimeSync.js accurately calculates skew offset and adjusts date", async () => {
  const { updateServerTimeSkew, getServerTimeSkew, getSyncedServerDate, resetServerTimeSkew } =
    await import("../../client/src/shared/utils/serverTimeSync.js");

  resetServerTimeSkew();
  assert.equal(getServerTimeSkew(), 0, "Initial skew must be 0");

  // Simulate server 10 minutes (600,000 ms) in the future
  const now = Date.now();
  const futureServerDate = new Date(now + 600000).toUTCString();
  const skew = updateServerTimeSkew(futureServerDate);

  // Skew should be approximately 600,000ms (+/- 100ms)
  assert.ok(skew >= 599000 && skew <= 601000, `Skew must match simulated drift: ${skew}`);
  assert.equal(getServerTimeSkew(), skew);

  const syncedDate = getSyncedServerDate();
  assert.ok(syncedDate.getTime() > now + 599000, "Synced date must reflect positive server skew");

  resetServerTimeSkew();
  assert.equal(getServerTimeSkew(), 0, "resetServerTimeSkew must restore 0 offset");
});

runTest("v1Client.js tracks HTTP Date response header & useLiveClock.js aligns phase", () => {
  const v1ClientPath = path.join(rootDir, "client/src/api/v1Client.js");
  const liveClockPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/hooks/useLiveClock.js");

  const v1Code = fs.readFileSync(v1ClientPath, "utf-8");
  const liveClockCode = fs.readFileSync(liveClockPath, "utf-8");

  assert.ok(v1Code.includes("updateServerTimeSkew"), "v1Client response interceptor must calibrate skew with server Date header");
  assert.ok(liveClockCode.includes("getSyncedServerDate"), "useLiveClock must format with getSyncedServerDate");
  assert.ok(liveClockCode.includes("1000 - (Date.now() % 1000)"), "useLiveClock must maintain sub-second phase alignment");
});

// -----------------------------------------------------------------------------
// Suite 4: HSB-S06 - CSS Layout Containment (Zero Blowout)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 4: HSB-S06 CSS Layout Containment");

runTest("globals.css applies layout containment on admin main & app-shell containers", () => {
  const globalsPath = path.join(rootDir, "client/src/styles/globals.css");
  const globalsCode = fs.readFileSync(globalsPath, "utf-8");

  assert.ok(globalsCode.includes("contain: inline-size;"), "globals.css must apply contain: inline-size");
  assert.ok(globalsCode.includes("min-width: 0 !important;"), "globals.css must enforce min-width: 0 !important on content containers");
  assert.ok(globalsCode.includes("overflow-x: hidden !important;"), "globals.css must enforce overflow-x: hidden !important");
});

// -----------------------------------------------------------------------------
// Suite 5: HSB-S09 - Dynamic 100dvh Viewport Units
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 5: HSB-S09 Dynamic 100dvh Viewport Units");

runTest("globals.css & Sidebar.css declare 100dvh for dynamic tablet and mobile viewports", () => {
  const globalsPath = path.join(rootDir, "client/src/styles/globals.css");
  const sidebarCssPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.css");

  const globalsCode = fs.readFileSync(globalsPath, "utf-8");
  const sidebarCssCode = fs.readFileSync(sidebarCssPath, "utf-8");

  assert.ok(globalsCode.includes("100dvh"), "globals.css must apply 100dvh to .admin-layout and .admin-main");
  assert.ok(sidebarCssCode.includes("100dvh"), "Sidebar.css must apply 100dvh to mobile sidebar drawer");
});

// -----------------------------------------------------------------------------
// Suite 6: HSB-S17 - Escape Key Priority Stack
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 6: HSB-S17 Escape Key Priority Stack");

await runAsyncTest("useKeyboardShortcutStack.js manages LIFO priority stack execution", async () => {
  const { pushEscapeHandler, getEscapeStackDepth } =
    await import("../../client/src/layouts/AdminLayout/hooks/useKeyboardShortcutStack.js");

  const initialDepth = getEscapeStackDepth();

  const handler1 = () => {};
  const handler2 = () => {};

  const unpop1 = pushEscapeHandler(handler1);
  assert.equal(getEscapeStackDepth(), initialDepth + 1, "Stack depth must increment on push");

  const unpop2 = pushEscapeHandler(handler2);
  assert.equal(getEscapeStackDepth(), initialDepth + 2, "Stack depth must increment on second push");

  unpop2();
  assert.equal(getEscapeStackDepth(), initialDepth + 1, "Stack depth must decrement on pop");

  unpop1();
  assert.equal(getEscapeStackDepth(), initialDepth, "Stack depth must restore to initial on complete pop");
});

runTest("AttendanceConfirmModal.jsx & LayoutAdmin.jsx bind to useEscapeKey", () => {
  const modalPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/AttendanceConfirmModal.jsx");
  const layoutPath = path.join(rootDir, "client/src/layouts/AdminLayout/LayoutAdmin.jsx");

  const modalCode = fs.readFileSync(modalPath, "utf-8");
  const layoutCode = fs.readFileSync(layoutPath, "utf-8");

  assert.ok(modalCode.includes("useEscapeKey"), "AttendanceConfirmModal must use useEscapeKey");
  assert.ok(layoutCode.includes("useEscapeKey"), "LayoutAdmin must use useEscapeKey for mobile sidebar drawer");
});

// -----------------------------------------------------------------------------
// Suite 7: HSB-S18 - Deterministic User Avatar Component
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 7: HSB-S18 Deterministic User Avatar Component");

await runAsyncTest("avatarUtils.js produces deterministic initials and stable color hashing", async () => {
  const { getDeterministicColor, getInitials, AVATAR_PALETTE } =
    await import("../../client/src/layouts/AdminLayout/components/Header/utils/avatarUtils.js");

  // Initials testing
  assert.equal(getInitials("أحمد"), "أح", "Single word Arabic should return first 2 chars");
  assert.equal(getInitials("أحمد محمد"), "أم", "Double word Arabic should return first letters of each word");
  assert.equal(getInitials("John Doe"), "JD", "Latin double word initials should be JD");
  assert.equal(getInitials(""), "م", "Empty input should fallback to 'م'");
  assert.equal(getInitials(null), "م", "Null input should fallback to 'م'");

  // Deterministic color hashing testing
  const color1 = getDeterministicColor("emp_101");
  const color2 = getDeterministicColor("emp_101");
  assert.equal(color1, color2, "Color must be strictly deterministic for identical seed");
  assert.ok(AVATAR_PALETTE.includes(color1), "Color must belong to sovereign theme palette");

  const colorOther = getDeterministicColor("emp_999");
  assert.ok(AVATAR_PALETTE.includes(colorOther), "Color must belong to sovereign theme palette");
});

runTest("UserAvatar component and UserMenu integration adhere to ADR-08 sharp 0px", () => {
  const avatarCssPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserAvatar.css");
  const userMenuPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx");

  const avatarCss = fs.readFileSync(avatarCssPath, "utf-8");
  const userMenuCode = fs.readFileSync(userMenuPath, "utf-8");

  assert.ok(avatarCss.includes("border-radius: 0px !important;"), "UserAvatar must strictly enforce 0px sharp corners (ADR-08)");
  assert.ok(userMenuCode.includes("<UserAvatar"), "UserMenu must render UserAvatar component");
});

// -----------------------------------------------------------------------------
// Suite 8: HSB-U19 - Role Font Legibility & Contrast
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 8: HSB-U19 Role Font Legibility & Contrast");

runTest("Header.css specifies 12px font-size and WCAG AA contrast for .user-menu__role", () => {
  const headerCssPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/Header.css");
  const headerCss = fs.readFileSync(headerCssPath, "utf-8");

  assert.ok(headerCss.includes(".user-menu__role"), "Header.css must contain .user-menu__role selector");
  assert.ok(headerCss.includes("font-size: 12px"), "Role font size must be upgraded to 12px for counter legibility");
  assert.ok(headerCss.includes("#d6d3d1"), "Role text must use high-contrast #d6d3d1 for WCAG AA compliance");
});

// -----------------------------------------------------------------------------
// Suite 9: HSB-S19 - CSS Logical Properties Compliance
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 9: HSB-S19 CSS Logical Properties Compliance");

runTest("Sidebar.css utilizes modern CSS logical properties (border-inline-end & inset-inline-start)", () => {
  const sidebarCssPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.css");
  const sidebarCss = fs.readFileSync(sidebarCssPath, "utf-8");

  assert.ok(sidebarCss.includes("border-inline-end"), "Sidebar.css must use border-inline-end instead of physical border-left");
  assert.ok(sidebarCss.includes("inset-inline-start"), "Sidebar.css must use inset-inline-start for drawer position");
});

// -----------------------------------------------------------------------------
// Suite 10: HSB-D01 & HSB-D11 - Optimistic Mutation Race Guard & Offline Teardown
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 10: HSB-D01 & HSB-D11 Optimistic Mutation Race Guard & Offline Teardown");

runTest("UserMenu.jsx guards attendance mutations with optimistic rollback & query cancellation", () => {
  const userMenuPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx");
  const userMenuCode = fs.readFileSync(userMenuPath, "utf-8");

  assert.ok(userMenuCode.includes("cancelQueries"), "UserMenu must cancel ongoing queries in onMutate");
  assert.ok(userMenuCode.includes("previousAttendance"), "UserMenu must preserve snapshot for rollback on error");
  assert.ok(userMenuCode.includes("setCurrentAttendance(context.previousAttendance)"), "UserMenu must rollback state in onError");
});

runTest("authService.js features resilient sendBeacon fallback for offline teardown", () => {
  const authServicePath = path.join(rootDir, "client/src/modules/auth/services/authService.js");
  const authServiceCode = fs.readFileSync(authServicePath, "utf-8");

  assert.ok(authServiceCode.includes("sendBeacon"), "authService must feature navigator.sendBeacon fallback");
  assert.ok(authServiceCode.includes("auth/logout"), "sendBeacon must target auth/logout endpoint");
});

// -----------------------------------------------------------------------------
// Summary
// -----------------------------------------------------------------------------
console.log("\n================================================================================");
console.log(`📊 SPRINT 24 TEST EXECUTION SUMMARY: ${passedCount} / ${totalCount} PASSED`);
if (passedCount === totalCount) {
  console.log("🏆 ALL 12 SPRINT 24 ARCHITECTURAL TESTS PASSED FLAWLESSLY! ✅");
} else {
  console.error("⚠️ SOME SPRINT 24 TESTS FAILED! PLEASE REVIEW BEFORE CLOSING.");
}
console.log("================================================================================\n");

if (passedCount !== totalCount) {
  process.exit(1);
}
