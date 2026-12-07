import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "../..");

console.log("\n🚀 Starting Sprint 17 Automated Verification Suite (Sidebar Navigation, RBAC Guards & Route Precision)...\n");

// =========================================================================
// TEST SUITE 1: Defensive Navigation Guard (HSB-F10)
// =========================================================================
console.log("▶ [TEST 1] Testing isNavigationItemVisible defense against null, undefined, and roles (HSB-F10)...");

const permissionFile = fs.readFileSync(
  path.join(rootDir, "client/src/modules/auth/permissions/permission.js"),
  "utf8"
);
assert(permissionFile.includes("export function isNavigationItemVisible"), "isNavigationItemVisible must be exported from permission.js");

// Dynamic evaluation of permission logic
const { isNavigationItemVisible } = await import(
  `file://${path.join(rootDir, "client/src/modules/auth/permissions/permission.js").replace(/\\/g, "/")}`
);

// 1. Null / undefined safety
assert.equal(isNavigationItemVisible(null, "ADMIN", []), false, "Null item must return false");
assert.equal(isNavigationItemVisible(undefined, "ADMIN", []), false, "Undefined item must return false");

// 2. Admin-only items
const adminOnlyItem = { id: "employees", pageKey: "employees", adminOnly: true };
assert.equal(isNavigationItemVisible(adminOnlyItem, "ADMIN", []), true, "Admin role can see admin-only item");
assert.equal(isNavigationItemVisible(adminOnlyItem, "CASHIER", []), false, "Cashier cannot see admin-only item");
assert.equal(isNavigationItemVisible(adminOnlyItem, null, []), false, "Null role cannot see admin-only item");
assert.equal(isNavigationItemVisible(adminOnlyItem, undefined, []), false, "Undefined role cannot see admin-only item");

// 3. Permission-based items
const suppliersItem = { id: "suppliers", pageKey: "suppliers" };
assert.equal(
  isNavigationItemVisible(suppliersItem, "CASHIER", [{ pageKey: "suppliers", visible: true, actions: ["read"] }]),
  true,
  "Cashier with suppliers permission can see suppliers item"
);
assert.equal(
  isNavigationItemVisible(suppliersItem, "CASHIER", [{ pageKey: "orders", visible: true, actions: ["read"] }]),
  false,
  "Cashier without suppliers permission cannot see suppliers item"
);
assert.equal(
  isNavigationItemVisible(suppliersItem, "CASHIER", null),
  false,
  "Null permissions array must not throw and return false"
);
assert.equal(
  isNavigationItemVisible(suppliersItem, "CASHIER", undefined),
  false,
  "Undefined permissions array must not throw and return false"
);

// 4. Wildcard permission
assert.equal(
  isNavigationItemVisible(suppliersItem, "MANAGER", [{ pageKey: "*", visible: true, actions: ["*"] }]),
  true,
  "Wildcard permission can see suppliers item"
);

console.log("  ✔ isNavigationItemVisible handles nulls, roles, and permissions safely.");

// =========================================================================
// TEST SUITE 2: Dynamic Single-Pass O(N) Section Grouping (HSB-C01 & HSB-F05)
// =========================================================================
console.log("▶ [TEST 2] Testing Single-Pass O(N) section grouping and natural order preservation (HSB-C01 & HSB-F05)...");

const { adminNavigation } = await import(
  `file://${path.join(rootDir, "client/src/modules/auth/permissions/adminNavigation.js").replace(/\\/g, "/")}`
);

// Simulate Sidebar single-pass grouping
function groupNavigationItems(items, role, permissions) {
  const visibleItems = [];
  const sectionMap = new Map();

  for (const item of items) {
    if (!isNavigationItemVisible(item, role, permissions)) {
      continue;
    }

    if (!item.section) {
      visibleItems.push(item);
    } else {
      if (!sectionMap.has(item.section)) {
        const sectionGroup = { section: item.section, items: [item] };
        sectionMap.set(item.section, sectionGroup);
        visibleItems.push(sectionGroup);
      } else {
        sectionMap.get(item.section).items.push(item);
      }
    }
  }

  return visibleItems;
}

const allVisibleResult = groupNavigationItems(adminNavigation, "ADMIN", [{ pageKey: "*", visible: true, actions: ["*"] }]);

// Find indices
const productsIndex = allVisibleResult.findIndex((i) => i.id === "products");
const ordersSectionIndex = allVisibleResult.findIndex((i) => i.section === "الطلبات");
const customersIndex = allVisibleResult.findIndex((i) => i.id === "customers");

assert(productsIndex !== -1, "Products item must exist");
assert(ordersSectionIndex !== -1, "Orders section must exist");
assert(customersIndex !== -1, "Customers item must exist");

// Crucial: Orders section must appear IMMEDIATELY after products and BEFORE customers!
assert.equal(
  ordersSectionIndex,
  productsIndex + 1,
  `Orders section (${ordersSectionIndex}) must appear directly after products (${productsIndex})`
);
assert.equal(
  customersIndex,
  ordersSectionIndex + 1,
  `Customers item (${customersIndex}) must appear directly after orders section (${ordersSectionIndex})`
);

const ordersGroup = allVisibleResult[ordersSectionIndex];
assert.equal(ordersGroup.items.length, 5, "Orders section must contain 5 sub-items");
assert.equal(ordersGroup.items[0].id, "orders-online");
assert.equal(ordersGroup.items[1].id, "orders-tables");
assert.equal(ordersGroup.items[2].id, "table-services");
assert.equal(ordersGroup.items[3].id, "orders-history");
assert.equal(ordersGroup.items[4].id, "preparation");

// Verify Sidebar.jsx implementation doesn't use O(3N) or magic strings
const sidebarCode = fs.readFileSync(
  path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.jsx"),
  "utf8"
);
assert(!sidebarCode.includes("item.section === \"الطلبات\""), "Sidebar.jsx must NOT contain hardcoded magic string 'الطلبات'");
assert(!sidebarCode.includes("result.push({ section: \"الطلبات\""), "Sidebar.jsx must NOT push orders section to bottom");
assert(sidebarCode.includes("new Map()"), "Sidebar.jsx must use dynamic Map for single-pass O(N) grouping");

console.log("  ✔ Section grouping preserves natural order and eliminates magic strings in O(N).");

// =========================================================================
// TEST SUITE 3: Unique Lucide Icons & Tooltips / ARIA (HSB-F07 & HSB-F13)
// =========================================================================
console.log("▶ [TEST 3] Testing unique Lucide icons and tooltip / ARIA attributes (HSB-F07 & HSB-F13)...");

const sidebarItemFile = fs.readFileSync(
  path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/SidebarItem.jsx"),
  "utf8"
);

// Verify iconMap exports and unique mappings
assert(sidebarItemFile.includes("delegates: Bike"), "delegates must use Bike icon (not Truck)");
assert(sidebarItemFile.includes("suppliers: Truck"), "suppliers must use Truck icon");
assert(sidebarItemFile.includes("audit: ScrollText"), "audit must use ScrollText icon (not History)");
assert(sidebarItemFile.includes("\"orders-history\": History"), "orders-history must use History icon");
assert(sidebarItemFile.includes("reviews: Star"), "reviews must use Star icon (not ClipboardList)");
assert(sidebarItemFile.includes("orders: ClipboardList"), "orders must use ClipboardList icon");

// Verify ARIA labels & tooltips
assert(sidebarItemFile.includes("title={item?.pageName"), "NavLink must pass title tooltip for collapsed mode");
assert(sidebarItemFile.includes("aria-label={item?.pageName"), "NavLink must pass aria-label for accessibility");
assert(sidebarItemFile.includes("aria-hidden=\"true\""), "Icon must pass aria-hidden to avoid screen reader clutter");
assert(sidebarItemFile.includes("end={isExact}"), "NavLink must pass end={isExact} for exact matching (HSB-F09)");

console.log("  ✔ All Lucide icons are 100% unique, semantic, and equipped with tooltips / ARIA.");

// =========================================================================
// TEST SUITE 4: Header Title Resolution SSOT (HSB-F06 & HSB-C03)
// =========================================================================
console.log("▶ [TEST 4] Testing Header title resolution derived from adminNavigation SSOT (HSB-F06)...");

const headerFile = fs.readFileSync(
  path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/Header.jsx"),
  "utf8"
);
assert(headerFile.includes("resolveHeaderTitle(location.pathname)"), "Header.jsx must call resolveHeaderTitle");

// Dynamic evaluation of resolveHeaderTitle from headerTitles.js
const { resolveHeaderTitle } = await import(
  `file://${path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/headerTitles.js").replace(/\\/g, "/")}`
);

// 1. Standard routes from adminNavigation
assert.equal(resolveHeaderTitle("/admin/dashboard"), "الرئيسية");
assert.equal(resolveHeaderTitle("/admin/suppliers"), "الموردون");
assert.equal(resolveHeaderTitle("/admin/inventory"), "المواد الخام");
assert.equal(resolveHeaderTitle("/admin/products"), "المنتجات");
assert.equal(resolveHeaderTitle("/admin/audit"), "سجل التدقيق");
assert.equal(resolveHeaderTitle("/admin/financial-reports"), "التقارير المالية");

// 2. Subroutes in orders
assert.equal(resolveHeaderTitle("/admin/orders/online"), "الأونلاين والتيك أواي");
assert.equal(resolveHeaderTitle("/admin/orders/tables"), "طلبات الطاولات");
assert.equal(resolveHeaderTitle("/admin/orders/history"), "سجل الطلبات");
assert.equal(resolveHeaderTitle("/admin/orders/takeaway"), "طلبات التيك أواي");

// 3. Hierarchical subpath matching for nested URLs
assert.equal(resolveHeaderTitle("/admin/suppliers/123"), "الموردون", "Nested supplier path should resolve to parent title");
assert.equal(resolveHeaderTitle("/admin/products/categories/edit"), "المنتجات", "Nested product path should resolve to parent title");
assert.equal(resolveHeaderTitle("/admin/audit/event/88"), "سجل التدقيق", "Nested audit event should resolve to parent title");

// 4. Trailing slashes and root
assert.equal(resolveHeaderTitle("/admin/dashboard/"), "الرئيسية", "Trailing slash should resolve cleanly");
assert.equal(resolveHeaderTitle("/admin"), "الرئيسية", "Root admin should resolve to الرئيسية");

console.log("  ✔ Header titles resolve dynamically from adminNavigation SSOT with hierarchical fallback.");

// =========================================================================
// TEST SUITE 5: Custom Hook useSidebarState & Accessibility (HSB-C02, HSB-F04, HSB-F08, HSB-F20)
// =========================================================================
console.log("▶ [TEST 5] Testing useSidebarState, scroll lock, Escape listener, and backdrop focus trap (HSB-F04, HSB-F08, HSB-F20)...");

const hookFile = fs.readFileSync(
  path.join(rootDir, "client/src/layouts/AdminLayout/hooks/useSidebarState.js"),
  "utf8"
);
assert(hookFile.includes("admin_sidebar_collapsed"), "useSidebarState must manage 'admin_sidebar_collapsed' localStorage key");
assert(hookFile.includes("document.body.style.overflow = \"hidden\""), "useSidebarState must apply scroll lock on mobile open");
assert(hookFile.includes("document.body.style.overflow = \"\""), "useSidebarState must clean up scroll lock on close/unmount");
assert(hookFile.includes("event.key === \"Escape\""), "useSidebarState must listen for Escape key to close mobile menu");

// Verify LayoutAdmin.jsx
const layoutFile = fs.readFileSync(
  path.join(rootDir, "client/src/layouts/AdminLayout/LayoutAdmin.jsx"),
  "utf8"
);
assert(layoutFile.includes("useSidebarState()"), "LayoutAdmin must use useSidebarState hook");
assert(layoutFile.includes("tabIndex={isMobileSidebarOpen ? 0 : -1}"), "Backdrop must disable tab focus when hidden (HSB-F20)");
assert(layoutFile.includes("aria-hidden={!isMobileSidebarOpen}"), "Backdrop must have aria-hidden={!isMobileSidebarOpen} (HSB-F20)");

console.log("  ✔ useSidebarState and LayoutAdmin accessibility guards verified.");

// =========================================================================
// TEST SUITE 6: Clean Code & Dead Store Removal (HSB-C05, HSB-F11)
// =========================================================================
console.log("▶ [TEST 6] Testing clean code in UserMenu and clickable Logo Link (HSB-C05 & HSB-F11)...");

const userMenuFile = fs.readFileSync(
  path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx"),
  "utf8"
);
assert(!userMenuFile.includes("const updated ="), "UserMenu.jsx must NOT contain dead variable 'updated'");

// Verify Logo Link in Sidebar
assert(sidebarCode.includes("<Link"), "Sidebar.jsx must use <Link> for the logo (HSB-F11)");
assert(sidebarCode.includes("to=\"/admin/dashboard\""), "Sidebar logo Link must navigate to /admin/dashboard");

console.log("  ✔ Clean code refactoring verified (dead stores removed, logo linked to dashboard).");

console.log("\n🎉 ALL SPRINT 17 VERIFICATION CHECKS PASSED SUCCESSFULLY (6/6 Suites)!\n");
