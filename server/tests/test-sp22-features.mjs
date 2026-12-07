import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "../..");

console.log("================================================================================");
console.log("🧪 RUNNING SUITE: SP-22 Realtime Network Status, Circuit Breaker & Shell Resilience");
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
// Suite 1: Content Error Boundary & Module Error Isolation (HSB-S01 & Rule 3)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 1: Content Error Boundary & Shell Isolation (HSB-S01 & Rule 3)");

test("HSB-S01: ContentErrorBoundary component exists with class lifecycle methods", () => {
  const filePath = path.join(rootDir, "client/src/layouts/AdminLayout/components/ErrorBoundary/ContentErrorBoundary.jsx");
  assert(fs.existsSync(filePath), "ContentErrorBoundary.jsx must exist");
  const code = fs.readFileSync(filePath, "utf8");
  assert(code.includes("class ContentErrorBoundary extends Component"), "Must be a class component");
  assert(code.includes("getDerivedStateFromError"), "Must implement getDerivedStateFromError");
  assert(code.includes("componentDidCatch"), "Must implement componentDidCatch");
  assert(code.includes("إعادة محاولة تحميل القسم"), "Must have localized Arabic retry button");
  assert(code.includes("العودة للوحة التحكم"), "Must have return to dashboard button");
});

test("HSB-S01 & Rule 3: LayoutAdmin.jsx wraps Outlet in ContentErrorBoundary keyed by pathname", () => {
  const layoutPath = path.join(rootDir, "client/src/layouts/AdminLayout/LayoutAdmin.jsx");
  const code = fs.readFileSync(layoutPath, "utf8");
  assert(code.includes("import ContentErrorBoundary from"), "LayoutAdmin must import ContentErrorBoundary");
  assert(
    /<ContentErrorBoundary\s+key=\{location\.pathname\}>/.test(code),
    "ContentErrorBoundary must wrap content with key={location.pathname} for automatic reset on navigation"
  );
});

// -----------------------------------------------------------------------------
// Suite 2: Dedicated Granular Content Suspense (HSB-S04)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 2: Granular Content Suspense & Skeleton Loader (HSB-S04)");

test("HSB-S04: ContentSkeletonLoader exists with accessible zero-CLS layout", () => {
  const filePath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Suspense/ContentSkeletonLoader.jsx");
  assert(fs.existsSync(filePath), "ContentSkeletonLoader.jsx must exist");
  const code = fs.readFileSync(filePath, "utf8");
  assert(code.includes("content-skeleton-loader"), "Must define content-skeleton-loader container");
  assert(code.includes('role="status"'), "Must define role='status' for accessibility");
  assert(code.includes('aria-busy="true"'), "Must define aria-busy='true'");
});

test("HSB-S04: LayoutAdmin wraps Outlet inside Suspense fallback={ContentSkeletonLoader}", () => {
  const layoutPath = path.join(rootDir, "client/src/layouts/AdminLayout/LayoutAdmin.jsx");
  const code = fs.readFileSync(layoutPath, "utf8");
  assert(code.includes("import ContentSkeletonLoader from"), "LayoutAdmin must import ContentSkeletonLoader");
  assert(
    /<Suspense\s+fallback=\{<ContentSkeletonLoader\s*\/>\}>[\s\S]*?<Outlet\s*\/>/.test(code),
    "LayoutAdmin must wrap Outlet in granular Suspense with ContentSkeletonLoader"
  );
});

// -----------------------------------------------------------------------------
// Suite 3: SSOT Route Titles Consolidation (HSB-C03)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 3: Single Source of Truth Route Titles Consolidation (HSB-C03)");

test("HSB-C03: headerTitles.js imports from routeMetadata.js and eliminates duplicate dictionaries", async () => {
  const headerTitlesPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/headerTitles.js");
  const code = fs.readFileSync(headerTitlesPath, "utf8");
  assert(code.includes('from "../../utils/routeMetadata.js"'), "headerTitles must import from routeMetadata.js");
  
  // Dynamically import headerTitles to verify runtime resolution
  const { resolveHeaderTitle, ROUTE_TITLES_MAP } = await import(
    `file://${headerTitlesPath.replace(/\\/g, "/")}`
  );
  assert(Object.isFrozen(ROUTE_TITLES_MAP), "ROUTE_TITLES_MAP must be frozen");
  assert.equal(resolveHeaderTitle("/admin/suppliers"), "الموردون", "Must resolve /admin/suppliers");
  assert.equal(resolveHeaderTitle("/admin/invoices"), "فواتير الطلبات", "Must resolve /admin/invoices");
  assert.equal(resolveHeaderTitle("/admin/orders/takeaway"), "طلبات التيك أواي", "Must resolve /admin/orders/takeaway");
});

// -----------------------------------------------------------------------------
// Suite 4: Title Flash & Race-Condition Immunity (HSB-F12 & HSB-D07)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 4: Title Flash Prevention & Pathname Binding (HSB-F12 & HSB-D07)");

test("HSB-F12 & HSB-D07: Header.jsx binds title override to active pathname and clears on route change", () => {
  const headerPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/Header.jsx");
  const code = fs.readFileSync(headerPath, "utf8");
  assert(code.includes("activePathnameRef.current = location.pathname"), "Must maintain active pathname reference");
  assert(code.includes("setLegacyOverrideTitle(null)"), "Must clear override title on route change");
  assert(
    code.includes("detail.pathname !== activePathnameRef.current"),
    "Must verify detail.pathname matches active route before applying title override"
  );
});

// -----------------------------------------------------------------------------
// Suite 5: Session Teardown Encapsulation & Socket-First Teardown (HSB-C06 & HSB-D06)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 5: Session Teardown Encapsulation & Socket-First Order (HSB-C06 & HSB-D06)");

test("HSB-C06 & HSB-D06: authService.terminateSession encapsulates token purge with Socket-First disconnect", () => {
  const authServicePath = path.join(rootDir, "client/src/modules/auth/services/authService.js");
  const code = fs.readFileSync(authServicePath, "utf8");
  assert(code.includes("terminateSession:"), "authService must define terminateSession");
  
  // Check ordering: disconnectAdminSocket must appear before removeItem
  const socketDisconnectIdx = code.indexOf("disconnectAdminSocket()");
  const tokenRemoveIdx = code.indexOf("localStorage.removeItem");
  assert(socketDisconnectIdx !== -1, "terminateSession must call disconnectAdminSocket");
  assert(tokenRemoveIdx !== -1, "terminateSession must evict tokens from storage");
  assert(
    socketDisconnectIdx < tokenRemoveIdx,
    "HSB-D06: disconnectAdminSocket must be executed BEFORE clearing tokens from localStorage"
  );
});

test("HSB-C06: UserMenu.jsx delegates logout to authService.terminateSession without raw storage manipulation", () => {
  const userMenuPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx");
  const code = fs.readFileSync(userMenuPath, "utf8");
  assert(code.includes("await authService.terminateSession()"), "UserMenu must call authService.terminateSession()");
  assert(!code.includes("localStorage.removeItem"), "UserMenu must not directly manipulate localStorage");
});

// -----------------------------------------------------------------------------
// Suite 6: LiveClock Low-Allocation Memory Optimization (HSB-C08)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 6: LiveClock Low-Allocation Memory Optimization (HSB-C08)");

test("HSB-C08: useLiveClock.js implements low-allocation day/date caching and formatter cache", async () => {
  const clockHookPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/hooks/useLiveClock.js");
  const code = fs.readFileSync(clockHookPath, "utf8");
  assert(code.includes("formattersCache"), "Must cache Intl.DateTimeFormat instances");
  assert(code.includes("cachedDayKey"), "Must maintain cachedDayKey to avoid formatting day/date every second");
  assert(code.includes("getCachedDateParts"), "Must use getCachedDateParts helper");

  const { formatClockDate } = await import(`file://${clockHookPath.replace(/\\/g, "/")}`);
  const d = new Date(2026, 10, 8, 14, 30, 45);
  const formatted = formatClockDate(d);
  assert(formatted.time, "Formatted must contain time string");
  assert(formatted.weekday, "Formatted must contain weekday string");
  assert(formatted.date, "Formatted must contain date string");
});

// -----------------------------------------------------------------------------
// Suite 7: Sharp Corners & Design Tokens Compliance (HSB-U03, HSB-U14, ADR-08)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 7: Sharp Corners & Design Tokens Compliance (HSB-U03 & HSB-U14)");

test("HSB-U03 & ADR-08: globals.css sets --sidebar-item-radius to 0px", () => {
  const globalsPath = path.join(rootDir, "client/src/styles/globals.css");
  const code = fs.readFileSync(globalsPath, "utf8");
  assert(code.includes("--sidebar-item-radius: 0px"), "globals.css must set --sidebar-item-radius to 0px");
});

test("HSB-U14: Sidebar.css active item uses official design token --sidebar-active-bg", () => {
  const sidebarCssPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.css");
  const code = fs.readFileSync(sidebarCssPath, "utf8");
  assert(code.includes("var(--sidebar-active-bg"), "Sidebar active item must use --sidebar-active-bg");
  assert(code.includes("var(--sidebar-active-text"), "Sidebar active item must use --sidebar-active-text");
});

// -----------------------------------------------------------------------------
// Suite 8: Mobile User Identity & Glassmorphic Blur (HSB-U15 & HSB-U18)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 8: Mobile User Identity & Glassmorphic Blur (HSB-U15 & HSB-U18)");

test("HSB-U15: UserMenu renders compact avatar badge for mobile viewports", () => {
  const userMenuPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx");
  const code = fs.readFileSync(userMenuPath, "utf8");
  assert(code.includes("user-menu__avatar-badge"), "UserMenu must render user-menu__avatar-badge");
  assert(code.includes("user-menu__avatar-initials"), "UserMenu must render initials");
});

test("HSB-U15: Header.css displays avatar badge on mobile (max-width: 640px)", () => {
  const headerCssPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/Header.css");
  const code = fs.readFileSync(headerCssPath, "utf8");
  assert(code.includes(".user-menu__avatar-badge"), "Header.css must style .user-menu__avatar-badge");
  assert(
    /@media\s*\(max-width:\s*640px\)[\s\S]*?\.user-menu__avatar-badge\s*\{[^}]*display:\s*flex/m.test(code),
    "Header.css must display avatar badge as flex on mobile viewports"
  );
});

test("HSB-U18: globals.css adds backdrop-filter blur(4px) to admin-sidebar-backdrop", () => {
  const globalsPath = path.join(rootDir, "client/src/styles/globals.css");
  const code = fs.readFileSync(globalsPath, "utf8");
  assert(
    /\.admin-sidebar-backdrop[\s\S]*?backdrop-filter:\s*blur\(4px\)/.test(code),
    "globals.css must add backdrop-filter: blur(4px) to .admin-sidebar-backdrop"
  );
});

// -----------------------------------------------------------------------------
// Suite 9: WCAG 2.4.7 Focus Visible & Scoped Cache Invalidation (HSB-U17 & HSB-D09)
// -----------------------------------------------------------------------------
console.log("\n📦 Suite 9: Focus Visible & Scoped Cache Invalidation (HSB-U17, HSB-D09 & Rule 5)");

test("HSB-U17: Header.css and Sidebar.css provide visible :focus-visible rings", () => {
  const headerCss = fs.readFileSync(path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/Header.css"), "utf8");
  const sidebarCss = fs.readFileSync(path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.css"), "utf8");
  
  assert(headerCss.includes(":focus-visible"), "Header.css must include :focus-visible rules");
  assert(sidebarCss.includes(":focus-visible"), "Sidebar.css must include :focus-visible rules");
  assert(sidebarCss.includes(".sidebar-item:focus-visible"), "Sidebar items must have :focus-visible ring");
});

test("HSB-D09: UserMenu.jsx scopes invalidation to attendance only, avoiding employees array wiping", () => {
  const userMenuPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx");
  const code = fs.readFileSync(userMenuPath, "utf8");
  assert(code.includes('queryKey: ["attendance"]'), "Must invalidate attendance queries");
  assert(!code.includes('queryKey: ["employees"]'), "Must not wipe entire employees query array on attendance actions");
});

test("Rule 5: Layout and Header components strictly comply with centralized Z-Index hierarchy", () => {
  const files = [
    path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/Header.css"),
    path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.css"),
    path.join(rootDir, "client/src/styles/globals.css"),
  ];
  for (const file of files) {
    const css = fs.readFileSync(file, "utf8");
    const lines = css.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.includes("z-index") && !line.includes("var(--z-") && !line.includes("/*")) {
        assert.fail(`Arbitrary z-index found in ${file}:${i + 1}: ${line}`);
      }
    }
  }
});

console.log("\n================================================================================");
console.log(`🎉 ALL ${passedTests}/${totalTests} SP-22 TEST SUITES PASSED 100%!`);
console.log("================================================================================");
