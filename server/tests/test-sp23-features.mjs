import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "../..");

console.log("================================================================================");
console.log("🧪 RUNNING SUITE: SP-23 Safe Session Teardown, Cache Purge & Ergonomics");
console.log("================================================================================");

let totalTests = 0;
let passedTests = 0;

function test(name, fn) {
  totalTests++;
  try {
    fn();
    passedTests++;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(`     Error: ${err.message}`);
    throw err;
  }
}

// -----------------------------------------------------------------------------
// Suite 1: React Query Cache Purge on Logout (HSB-F01)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 1: React Query Cache Purge on Logout (HSB-F01)");

test("HSB-F01: UserMenu.jsx calls queryClient.clear() during session teardown", () => {
  const filePath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx");
  const code = fs.readFileSync(filePath, "utf8");
  assert(code.includes("queryClient.clear()"), "UserMenu must call queryClient.clear() to purge all cached data on logout");
});

// -----------------------------------------------------------------------------
// Suite 2: In-Flight Logout Guard & Multi-Click Defense (HSB-F14)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 2: In-Flight Logout Guard (HSB-F14)");

test("HSB-F14: UserMenu manages isLoggingOut state and disables the logout button", () => {
  const filePath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx");
  const code = fs.readFileSync(filePath, "utf8");
  assert(code.includes("const [isLoggingOut, setIsLoggingOut] = useState(false)"), "Must define isLoggingOut state");
  assert(code.includes("if (isLoggingOut) return"), "Must guard logout against duplicate in-flight triggers");
  assert(
    /<button[^>]*className="user-menu__logout"[^>]*disabled=\{isLoggingOut\}/.test(code),
    "Logout button must have disabled={isLoggingOut}"
  );
});

// -----------------------------------------------------------------------------
// Suite 3: Pure Stable Cairo Formatters Verification (HSB-F19)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 3: Pure Stable Cairo Formatters Verification (HSB-F19)");

test("HSB-F19: useLiveClock maintains formatter and date cache without per-second re-instantiation", async () => {
  const clockHookPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/hooks/useLiveClock.js");
  const code = fs.readFileSync(clockHookPath, "utf8");
  assert(code.includes("formattersCache"), "Must maintain formattersCache");
  assert(code.includes("cachedDayKey"), "Must maintain cachedDayKey");

  const { formatClockDate } = await import(`file://${clockHookPath.replace(/\\/g, "/")}`);
  const d1 = new Date();
  const d2 = new Date(Date.now() + 1000);
  const f1 = formatClockDate(d1);
  const f2 = formatClockDate(d2);
  assert.equal(f1.weekday, f2.weekday, "Weekday must remain cached for the same day");
  assert.equal(f1.date, f2.date, "Date must remain cached for the same day");
});

// -----------------------------------------------------------------------------
// Suite 4: Zustand Selector Optimization via useShallow (HSB-C07)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 4: Zustand Selector Consolidation via useShallow (HSB-C07)");

test("HSB-C07: UserMenu.jsx consolidates authStore subscriptions into useShallow selector", () => {
  const filePath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx");
  const code = fs.readFileSync(filePath, "utf8");
  assert(code.includes('import { useShallow } from "zustand/react/shallow"'), "Must import useShallow from zustand/react/shallow");
  assert(
    /useAuthStore\s*\(\s*useShallow\s*\(\s*\(state\)\s*=>\s*\(?\{/.test(code),
    "Must wrap store selectors in useShallow"
  );
  assert(!code.includes("useAuthStore((state) => state.clearAuth)"), "Must not use scattered single-field selectors");
});

// -----------------------------------------------------------------------------
// Suite 5: Dead Code Elimination in iconMap (HSB-C09)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 5: Dead Code Elimination in iconMap (HSB-C09)");

test("HSB-C09: SidebarItem.jsx removes dead keys 'sales' and 'settings' and freezes iconMap", () => {
  const filePath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/SidebarItem.jsx");
  const code = fs.readFileSync(filePath, "utf8");
  assert(!code.includes("sales:"), "iconMap must not contain unused 'sales' key");
  assert(!code.includes("settings:"), "iconMap must not contain unused 'settings' key");
  assert(!code.includes("ShoppingCart"), "Must not import unused ShoppingCart icon");
  assert(!code.includes("Settings,"), "Must not import unused Settings icon");
  assert(code.includes("export const iconMap = Object.freeze({"), "iconMap must be frozen with Object.freeze");
  assert(code.includes("dashboard: LayoutDashboard"), "iconMap must contain dashboard");
  assert(code.includes("suppliers: Truck"), "iconMap must contain suppliers");
  assert(code.includes("drawer: Wallet"), "iconMap must contain drawer");
});

// -----------------------------------------------------------------------------
// Suite 6: CSS Negative Margin Hacks Cleanup (HSB-C10)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 6: CSS Negative Margin Hacks Cleanup (HSB-C10)");

test("HSB-C10: Sidebar.css does not contain negative margin hacks or calc(-1 * ...)", () => {
  const filePath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.css");
  const code = fs.readFileSync(filePath, "utf8");
  assert(!code.includes("calc(-1"), "Sidebar.css must not use calc(-1 * ...) negative margin hacks");
  assert(!/margin\s*:\s*-[0-9]/.test(code), "Sidebar.css must not contain negative margin definitions");
});

// -----------------------------------------------------------------------------
// Suite 7: Virtual DOM Optimization with React.memo (HSB-C11)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 7: Virtual DOM Optimization with React.memo (HSB-C11)");

test("HSB-C11: Navigation components are exported wrapped in React.memo", () => {
  const itemPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/SidebarItem.jsx");
  const treePath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/components/SidebarNavTree.jsx");
  const sectionPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/components/SidebarSection.jsx");

  assert(fs.readFileSync(itemPath, "utf8").includes("export default memo(SidebarItem)"), "SidebarItem must use memo");
  assert(fs.readFileSync(treePath, "utf8").includes("export default memo(SidebarNavTree)"), "SidebarNavTree must use memo");
  assert(fs.readFileSync(sectionPath, "utf8").includes("export default memo(SidebarSection)"), "SidebarSection must use memo");
});

// -----------------------------------------------------------------------------
// Suite 8: OCC Concurrency Encapsulation (HSB-C13)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 8: OCC Concurrency Encapsulation in useCheckOut (HSB-C13)");

test("HSB-C13: useCheckOut encapsulates expectedVersion and UserMenu passes clean attendanceId", () => {
  const hookPath = path.join(rootDir, "client/src/modules/auth/hooks/useCheckOut.js");
  const hookCode = fs.readFileSync(hookPath, "utf8");
  assert(
    hookCode.includes("storeAtt?.version"),
    "useCheckOut must resolve expectedVersion internally from store if omitted"
  );

  const userMenuPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx");
  const userMenuCode = fs.readFileSync(userMenuPath, "utf8");
  assert(
    !userMenuCode.includes("const expectedVersion = Number"),
    "UserMenu must not extract or manage expectedVersion manually"
  );
  assert(
    userMenuCode.includes("checkOut.mutate(\n          { attendanceId: String(attendanceId) }") ||
    userMenuCode.includes("checkOut.mutate({\n          attendanceId: String(attendanceId)"),
    "UserMenu must pass clean attendanceId object to checkOut.mutate"
  );
});

// -----------------------------------------------------------------------------
// Suite 9: Deep Immutability Navigation Matrix (HSB-C15)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 9: Deep Immutability Navigation Matrix (HSB-C15)");

test("HSB-C15: adminNavigation is deeply frozen and child objects cannot be modified", async () => {
  const navPath = path.join(rootDir, "client/src/modules/auth/permissions/adminNavigation.js");
  const { adminNavigation } = await import(`file://${navPath.replace(/\\/g, "/")}`);

  assert(Object.isFrozen(adminNavigation), "adminNavigation array must be frozen");
  assert(adminNavigation.length >= 18, "adminNavigation must contain all items");
  assert(Object.isFrozen(adminNavigation[0]), "Child object 0 must be frozen");
  assert(Object.isFrozen(adminNavigation[5]), "Child object 5 must be frozen");
  assert(Object.isFrozen(adminNavigation[adminNavigation.length - 1]), "Last child object must be frozen");

  assert.throws(
    () => {
      adminNavigation[0].pageName = "Hacked Title";
    },
    /Cannot assign to read only property|read-only/i,
    "Mutating deep child properties must throw in strict mode"
  );
});

// -----------------------------------------------------------------------------
// Suite 10: Date Formatting Consistency & Error Abstraction (HSB-C17)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 10: Date Formatting Consistency (HSB-C17)");

test("HSB-C17: UserMenu uses standardized ar-EG-u-nu-latn with Africa/Cairo timezone", () => {
  const filePath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx");
  const code = fs.readFileSync(filePath, "utf8");
  assert(code.includes('"ar-EG-u-nu-latn"'), "Must use ar-EG-u-nu-latn for consistent Latin digits in Arabic locales");
  assert(code.includes('timeZone: "Africa/Cairo"'), "Must enforce Africa/Cairo timezone");
});

// -----------------------------------------------------------------------------
// Suite 11: Skip-to-Content Link for WCAG 2.1 (HSB-C18)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 11: Skip-to-Content Link for WCAG 2.1 Access (HSB-C18)");

test("HSB-C18: LayoutAdmin includes skip-to-content link pointing to accessible #main-content landmark", () => {
  const layoutPath = path.join(rootDir, "client/src/layouts/AdminLayout/LayoutAdmin.jsx");
  const shellPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/AbstractShell/AppShell.jsx");
  const globalsPath = path.join(rootDir, "client/src/styles/globals.css");

  const layoutCode = fs.readFileSync(layoutPath, "utf8");
  const shellCode = fs.readFileSync(shellPath, "utf8");
  const globalsCode = fs.readFileSync(globalsPath, "utf8");

  assert(
    layoutCode.includes('<a href="#main-content" className="admin-skip-to-content">'),
    "LayoutAdmin must include accessible skip-to-content link"
  );
  assert(
    shellCode.includes('id="main-content"'),
    "AppShell main landmark must define id='main-content'"
  );
  assert(
    globalsCode.includes(".admin-skip-to-content"),
    "globals.css must define .admin-skip-to-content styles"
  );
  assert(
    globalsCode.includes(".admin-skip-to-content:focus-visible"),
    "globals.css must provide visible focus state for skip-to-content link"
  );
});

// -----------------------------------------------------------------------------
// Suite 12: Arabic Typography Ligatures Preservation (HSB-U12)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 12: Arabic Typography Ligatures Preservation (HSB-U12)");

test("HSB-U12: Sidebar.css does not apply letter-spacing on Arabic section titles", () => {
  const filePath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.css");
  const code = fs.readFileSync(filePath, "utf8");
  
  // Verify letter-spacing: normal is used instead of positive tracking
  assert(
    /\.sidebar-section__title\s*\{[^}]*letter-spacing:\s*normal/m.test(code) ||
    !/\.sidebar-section__title\s*\{[^}]*letter-spacing:\s*0\.[0-9]/m.test(code),
    "Sidebar.css must not use positive letter-spacing on .sidebar-section__title"
  );
  assert(!code.includes("letter-spacing: 0.5px"), "Must not have letter-spacing: 0.5px");
});

console.log("\n================================================================================");
console.log(`🎉 ALL ${passedTests}/${totalTests} SP-23 TEST SUITES PASSED 100%!`);
console.log("================================================================================");
