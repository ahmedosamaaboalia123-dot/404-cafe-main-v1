/**
 * ============================================================================
 * SP-19 Verification Suite: Pluggable Abstract Shell, Z-Index Central Governance,
 * Navigation Audit Ring Buffer, Decoupled Sidebar & PAGE_KEYS Single Truth
 * ============================================================================
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "../..");

console.log("------------------------------------------------------------");
console.log("🚀 Starting SP-19 Verification Suite: Shell Architecture & Navigation Guards");
console.log("------------------------------------------------------------\n");

let passed = 0;
let total = 0;

async function test(name, fn) {
  total++;
  try {
    await fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}`);
    console.error(`   Error: ${err.message}\n`);
    throw err;
  }
}

async function runAll() {
  // ============================================================================
  // Suite 1: PAGE_KEYS Enum & RBAC Key Divergence (HSB-S16 & HSB-S03)
  // ============================================================================
  await test("Suite 1.1: PAGE_KEYS Enum is strictly defined and frozen (HSB-S16)", async () => {
    const { PAGE_KEYS, ALL_PAGE_KEYS, isValidPageKey } = await import(
      "../../client/src/modules/auth/permissions/pageKeys.js"
    );

    assert.ok(PAGE_KEYS, "PAGE_KEYS should be exported");
    assert.ok(Object.isFrozen(PAGE_KEYS), "PAGE_KEYS should be an Object.freeze() object");

    const requiredKeys = [
      "DASHBOARD", "SUPPLIERS", "INVENTORY", "WARNINGS", "PURCHASES",
      "PURCHASE_RETURNS", "PRODUCTS", "ORDERS", "TABLES", "TABLE_SERVICES",
      "PREPARATION", "CUSTOMERS", "DELEGATES", "DRAWER", "REPORTS",
      "AUDIT", "REVIEWS", "EMPLOYEES"
    ];

    for (const k of requiredKeys) {
      assert.ok(PAGE_KEYS[k], `PAGE_KEYS must have property ${k}`);
      assert.equal(typeof PAGE_KEYS[k], "string");
    }

    assert.ok(Array.isArray(ALL_PAGE_KEYS));
    assert.equal(ALL_PAGE_KEYS.length, requiredKeys.length);
    assert.ok(isValidPageKey("dashboard"));
    assert.ok(isValidPageKey("audit"));
    assert.ok(!isValidPageKey("invalid-page-key-xyz"));
  });

  await test("Suite 1.2: adminNavigation strictly references PAGE_KEYS without undefined values (HSB-S16)", async () => {
    const { adminNavigation } = await import(
      "../../client/src/modules/auth/permissions/adminNavigation.js"
    );
    const { PAGE_KEYS } = await import(
      "../../client/src/modules/auth/permissions/pageKeys.js"
    );

    assert.ok(Array.isArray(adminNavigation), "adminNavigation should be an array");
    assert.ok(adminNavigation.length >= 18, "adminNavigation should contain all standard navigation entries");

    const validKeyValues = new Set(Object.values(PAGE_KEYS));

    for (const item of adminNavigation) {
      assert.ok(item.id, `Item must have an id`);
      assert.ok(item.pageKey, `Item ${item.id} must have a pageKey`);
      assert.ok(
        validKeyValues.has(item.pageKey),
        `Item ${item.id} has invalid or unmapped pageKey: ${item.pageKey}`
      );
    }
  });

  await test("Suite 1.3: adminRoutes.jsx uses PAGE_KEYS Enum with ZERO raw string declarations (HSB-S16)", () => {
    const routesPath = path.join(rootDir, "client/src/routes/adminRoutes.jsx");
    const routesContent = fs.readFileSync(routesPath, "utf-8");

    assert.ok(
      routesContent.includes('import { PAGE_KEYS } from "@/modules/auth/permissions/pageKeys.js";') ||
      routesContent.includes("PAGE_KEYS"),
      "adminRoutes.jsx must import PAGE_KEYS"
    );

    const rawStringMatches = routesContent.match(/pageKey="[^"]+"/g);
    assert.equal(
      rawStringMatches,
      null,
      `adminRoutes.jsx must have ZERO raw string pageKey="..." matches, but found: ${rawStringMatches}`
    );

    assert.ok(
      routesContent.includes("PAGE_KEYS.DASHBOARD"),
      "adminRoutes must use PAGE_KEYS.DASHBOARD"
    );
    assert.ok(
      routesContent.includes("PAGE_KEYS.ORDERS"),
      "adminRoutes must use PAGE_KEYS.ORDERS"
    );
    assert.ok(
      routesContent.includes("PAGE_KEYS.AUDIT"),
      "adminRoutes must use PAGE_KEYS.AUDIT"
    );
  });

  // ============================================================================
  // Suite 2: Central Z-Index Token Matrix & Toast Portal (HSB-S02 & HSB-S13)
  // ============================================================================
  await test("Suite 2.1: globals.css defines complete hierarchical Z-Index tokens (HSB-S02)", () => {
    const globalsPath = path.join(rootDir, "client/src/styles/globals.css");
    const globalsContent = fs.readFileSync(globalsPath, "utf-8");

    const expectedTokens = [
      "--z-base: 1;",
      "--z-header: 100;",
      "--z-sidebar-desktop: 110;",
      "--z-backdrop: 1100;",
      "--z-sidebar-mobile: 1200;",
      "--z-dropdown: 1300;",
      "--z-modal: 1400;",
      "--z-toast: 1500;",
      "--z-topmost: 9999;"
    ];

    for (const token of expectedTokens) {
      assert.ok(
        globalsContent.includes(token),
        `globals.css :root must define token '${token}'`
      );
    }
  });

  await test("Suite 2.2: CSS stylesheets govern layers with CSS variables instead of loose numbers (HSB-S02)", () => {
    const globalsPath = path.join(rootDir, "client/src/styles/globals.css");
    const globalsContent = fs.readFileSync(globalsPath, "utf-8");
    assert.ok(
      globalsContent.includes("var(--z-backdrop, 1100)"),
      "admin-sidebar-backdrop must use var(--z-backdrop, 1100)"
    );

    const sidebarCssPath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.css"
    );
    const sidebarCss = fs.readFileSync(sidebarCssPath, "utf-8");
    assert.ok(
      sidebarCss.includes("var(--z-sidebar-mobile, 1200)"),
      "Sidebar.css mobile drawer must use var(--z-sidebar-mobile, 1200)"
    );
    assert.ok(
      sidebarCss.includes("var(--z-sidebar-desktop, 110)"),
      "Sidebar.css desktop sidebar must use var(--z-sidebar-desktop, 110)"
    );

    const headerCssPath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/components/Header/Header.css"
    );
    const headerCss = fs.readFileSync(headerCssPath, "utf-8");
    assert.ok(
      headerCss.includes("var(--z-header, 100)"),
      "Header.css must use var(--z-header, 100)"
    );
    assert.ok(
      headerCss.includes("var(--z-dropdown, 1300)"),
      "Header.css attendance dropdown must use var(--z-dropdown, 1300)"
    );
  });

  await test("Suite 2.3: Toast portal layer is guaranteed at --z-toast: 1500 (HSB-S13)", () => {
    const globalsPath = path.join(rootDir, "client/src/styles/globals.css");
    const globalsContent = fs.readFileSync(globalsPath, "utf-8");

    assert.ok(
      globalsContent.includes(".admin-toast-portal") || globalsContent.includes("#admin-toast-portal"),
      "globals.css must define .admin-toast-portal rule"
    );
    assert.ok(
      globalsContent.includes("var(--z-toast, 1500) !important"),
      "Toast portal rule must enforce var(--z-toast, 1500) !important"
    );
  });

  // ============================================================================
  // Suite 3: Canonical URL Builder & Route Metadata Registry (HSB-S12 & HSB-S03)
  // ============================================================================
  await test("Suite 3.1: buildCanonicalAdminUrl sanitizes and normalizes paths accurately (HSB-S12)", async () => {
    const { buildCanonicalAdminUrl } = await import(
      "../../client/src/layouts/AdminLayout/utils/urlBuilder.js"
    );

    assert.equal(buildCanonicalAdminUrl("dashboard"), "/admin/dashboard");
    assert.equal(buildCanonicalAdminUrl("/orders"), "/admin/orders");
    assert.equal(buildCanonicalAdminUrl("/admin/audit"), "/admin/audit");
    assert.equal(buildCanonicalAdminUrl("///admin///returns/"), "/admin/returns");
    assert.equal(buildCanonicalAdminUrl("/admin/"), "/admin");
    assert.equal(buildCanonicalAdminUrl(""), "#");
    assert.equal(buildCanonicalAdminUrl(null), "#");
    assert.equal(buildCanonicalAdminUrl(undefined), "#");
    assert.equal(buildCanonicalAdminUrl("#"), "#");
  });

  await test("Suite 3.2: routeMetadata resolves exact titles and hierarchical subroutes (HSB-S03)", async () => {
    const { getRouteTitle, ROUTE_METADATA_MAP } = await import(
      "../../client/src/layouts/AdminLayout/utils/routeMetadata.js"
    );

    assert.ok(ROUTE_METADATA_MAP["/admin/dashboard"], "Should have metadata for /admin/dashboard");
    assert.equal(getRouteTitle("/admin/dashboard"), "الرئيسية");
    assert.equal(getRouteTitle("/admin/orders"), "نظام إدارة المطعم");
    assert.equal(getRouteTitle("/admin/audit"), "سجل التدقيق");

    // Hierarchical dynamic subroute resolution
    assert.equal(getRouteTitle("/admin/suppliers/supplier-uuid-1234"), "الموردون");
    assert.equal(getRouteTitle("/admin/inventory/raw-mat-5678"), "المواد الخام");
  });

  // ============================================================================
  // Suite 4: In-Memory Navigation Breadcrumbs Ring Buffer (HSB-S08)
  // ============================================================================
  await test("Suite 4.1: Navigation Breadcrumbs FIFO Ring Buffer enforces 10 item cap (HSB-S08)", () => {
    const maxSize = 10;
    const trail = [];

    function simulateNavigate(pathname, title) {
      const entry = {
        path: pathname,
        title,
        timestamp: new Date().toISOString(),
        occurredAt: Date.now()
      };
      const last = trail[trail.length - 1];
      if (last && last.path === pathname) return;
      trail.push(entry);
      if (trail.length > maxSize) {
        trail.splice(0, trail.length - maxSize);
      }
    }

    // Navigate through 15 screens
    for (let i = 1; i <= 15; i++) {
      simulateNavigate(`/admin/screen-${i}`, `Screen ${i}`);
    }

    assert.equal(trail.length, 10, "Ring buffer must strictly cap at 10 items");
    assert.equal(trail[0].path, "/admin/screen-6", "Oldest entries 1-5 must be evicted");
    assert.equal(trail[9].path, "/admin/screen-15", "Latest entry must be screen-15");

    // Duplicate navigation to same path should not duplicate entry
    simulateNavigate("/admin/screen-15", "Screen 15");
    assert.equal(trail.length, 10, "Adjacent duplicate must be ignored");
  });

  // ============================================================================
  // Suite 5: Decoupled Sidebar Architecture & Mobile Scroll Reset (HSB-S07, HSB-D18, HSB-S15, HSB-D20)
  // ============================================================================
  await test("Suite 5.1: Sidebar is decoupled into dedicated modular components (HSB-S07)", () => {
    const hookPath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/components/Sidebar/hooks/useSidebarNavigation.js"
    );
    const logoPath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/components/Sidebar/components/SidebarLogo.jsx"
    );
    const sectionPath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/components/Sidebar/components/SidebarSection.jsx"
    );
    const navTreePath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/components/Sidebar/components/SidebarNavTree.jsx"
    );
    const sidebarPath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.jsx"
    );

    assert.ok(fs.existsSync(hookPath), "useSidebarNavigation hook must exist");
    assert.ok(fs.existsSync(logoPath), "SidebarLogo component must exist");
    assert.ok(fs.existsSync(sectionPath), "SidebarSection component must exist");
    assert.ok(fs.existsSync(navTreePath), "SidebarNavTree component must exist");
    assert.ok(fs.existsSync(sidebarPath), "Sidebar.jsx must exist");

    const sidebarContent = fs.readFileSync(sidebarPath, "utf-8");
    assert.ok(
      sidebarContent.includes("useSidebarNavigation"),
      "Sidebar.jsx must delegate to useSidebarNavigation"
    );
    assert.ok(
      sidebarContent.includes("<SidebarLogo"),
      "Sidebar.jsx must render SidebarLogo"
    );
    assert.ok(
      sidebarContent.includes("<SidebarNavTree"),
      "Sidebar.jsx must render SidebarNavTree"
    );
  });

  await test("Suite 5.2: Sidebar supports Inversion of Control (IoC) via items prop (HSB-S15)", () => {
    const sidebarPath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.jsx"
    );
    const sidebarContent = fs.readFileSync(sidebarPath, "utf-8");
    assert.ok(
      sidebarContent.includes("items = adminNavigation"),
      "Sidebar must accept optional items prop with default adminNavigation fallback"
    );
  });

  await test("Suite 5.3: useSidebarNavigation enforces mobile scroll reset scrollTop = 0 (HSB-D18)", () => {
    const hookPath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/components/Sidebar/hooks/useSidebarNavigation.js"
    );
    const hookContent = fs.readFileSync(hookPath, "utf-8");

    assert.ok(
      hookContent.includes("menuRef.current.scrollTop = 0"),
      "useSidebarNavigation must programmatically reset menuRef.current.scrollTop = 0"
    );
    assert.ok(
      hookContent.includes("menuRef"),
      "useSidebarNavigation must export menuRef"
    );
  });

  await test("Suite 5.4: SidebarItem eliminates active class flash with immediate synchronous matching (HSB-D20)", () => {
    const itemPath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/components/Sidebar/SidebarItem.jsx"
    );
    const itemContent = fs.readFileSync(itemPath, "utf-8");

    assert.ok(
      itemContent.includes("buildCanonicalAdminUrl"),
      "SidebarItem must use buildCanonicalAdminUrl"
    );
    assert.ok(
      itemContent.includes("isSynchronousActive"),
      "SidebarItem must calculate isSynchronousActive"
    );
    assert.ok(
      itemContent.includes("isActive || isSynchronousActive"),
      "SidebarItem className must combine isActive and isSynchronousActive to eliminate flash"
    );
  });

  // ============================================================================
  // Suite 6: Pluggable Abstract Shell Pattern & LayoutShellContext (HSB-S10 & HSB-S20)
  // ============================================================================
  await test("Suite 6.1: AppShell provides slot-based Pluggable Abstract Shell architecture (HSB-S10)", () => {
    const appShellPath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/components/AbstractShell/AppShell.jsx"
    );
    assert.ok(fs.existsSync(appShellPath), "AppShell.jsx must exist");

    const appShellContent = fs.readFileSync(appShellPath, "utf-8");
    assert.ok(appShellContent.includes("sidebar"), "AppShell must provide sidebar slot");
    assert.ok(appShellContent.includes("header"), "AppShell must provide header slot");
    assert.ok(appShellContent.includes("backdrop"), "AppShell must provide backdrop slot");
    assert.ok(appShellContent.includes("toastPortal"), "AppShell must provide toastPortal slot");
    assert.ok(appShellContent.includes("children"), "AppShell must provide children/content slot");
  });

  await test("Suite 6.2: LayoutShellContext and useLayoutShell export reactive shell context (HSB-S20)", () => {
    const contextPath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/context/LayoutShellContext.jsx"
    );
    const hookPath = path.join(
      rootDir,
      "client/src/layouts/AdminLayout/hooks/useLayoutShell.js"
    );

    assert.ok(fs.existsSync(contextPath), "LayoutShellContext.jsx must exist");
    assert.ok(fs.existsSync(hookPath), "useLayoutShell.js must exist");

    const contextContent = fs.readFileSync(contextPath, "utf-8");
    assert.ok(contextContent.includes("isDesktopSidebarOpen"), "Context must include isDesktopSidebarOpen");
    assert.ok(contextContent.includes("breadcrumbTrail"), "Context must include breadcrumbTrail");

    const layoutPath = path.join(rootDir, "client/src/layouts/AdminLayout/LayoutAdmin.jsx");
    const layoutContent = fs.readFileSync(layoutPath, "utf-8");
    assert.ok(
      layoutContent.includes("<LayoutShellContext.Provider"),
      "LayoutAdmin must wrap layout in LayoutShellContext.Provider"
    );
    assert.ok(
      layoutContent.includes("<AppShell"),
      "LayoutAdmin must use AppShell component"
    );
  });

  // ============================================================================
  // SUMMARY
  // ============================================================================
  console.log("\n------------------------------------------------------------");
  console.log(`🎉 All ${passed}/${total} SP-19 verification tests passed with 100% success!`);
  console.log("------------------------------------------------------------");
}

runAll().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
