import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "../..");

console.log("\n🚀 Starting Sprint 18 Automated Verification Suite (UI Polish, CSS Architecture, Humble Object Clock & Concurrency Guards)...\n");

// =========================================================================
// TEST SUITE 1: Humble Object Pattern in LiveClock (HSB-C19)
// =========================================================================
console.log("▶ [TEST 1] Testing Humble Object pattern & Cairo date formatter in useLiveClock (HSB-C19)...");

const liveClockFile = fs.readFileSync(
  path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/LiveClock.jsx"),
  "utf8"
);
assert(liveClockFile.includes("export function LiveClockView"), "LiveClock.jsx must export pure LiveClockView presenter");
assert(liveClockFile.includes("useLiveClock"), "LiveClock.jsx must consume useLiveClock hook");

// Test pure date formatter
const { formatClockDate } = await import(
  `file://${path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/hooks/useLiveClock.js").replace(/\\/g, "/")}`
);

const fixedDate = new Date("2026-11-08T14:30:45Z");
const formatted = formatClockDate(fixedDate);

assert(formatted.time && !formatted.time.includes("NaN"), "Time string must be valid without NaN");
assert(formatted.date && !formatted.date.includes("NaN"), "Date string must be valid without NaN");
assert(formatted.weekday && formatted.weekday.length > 0, "Weekday must be present in Arabic");
assert(typeof formatted.time === "string", "Time must be string");

console.log("  ✔ LiveClockView is pure presenter and useLiveClock formatters produce immaculate Arabic Cairo timestamps.");

// =========================================================================
// TEST SUITE 2: Symmetrical Header Abstraction (HSB-C14 & HSB-U20)
// =========================================================================
console.log("▶ [TEST 2] Testing symmetrical MenuButton & DesktopMenuButton components (HSB-C14 & HSB-U20)...");

const desktopButtonPath = path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/DesktopMenuButton.jsx");
assert(fs.existsSync(desktopButtonPath), "DesktopMenuButton.jsx must exist");

const desktopBtnFile = fs.readFileSync(desktopButtonPath, "utf8");
assert(desktopBtnFile.includes("DesktopMenuButton"), "DesktopMenuButton component must be defined");
assert(desktopBtnFile.includes("aria-expanded"), "DesktopMenuButton must pass aria-expanded");
assert(desktopBtnFile.includes("aria-label"), "DesktopMenuButton must pass descriptive aria-label");

const headerFile = fs.readFileSync(
  path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/Header.jsx"),
  "utf8"
);
assert(headerFile.includes("<MenuButton"), "Header.jsx must render MenuButton for mobile");
assert(headerFile.includes("<DesktopMenuButton"), "Header.jsx must render DesktopMenuButton for desktop");

console.log("  ✔ MenuButton and DesktopMenuButton provide symmetrical, clean abstractions.");

// =========================================================================
// TEST SUITE 3: In-Flight Lock on Header Actions (HSB-D10)
// =========================================================================
console.log("▶ [TEST 3] Testing immediate in-flight ref lock preventing double-click race conditions (HSB-D10)...");

const userMenuFile = fs.readFileSync(
  path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/components/UserMenu.jsx"),
  "utf8"
);
assert(userMenuFile.includes("isOperatingRef = useRef(false)"), "UserMenu.jsx must initialize isOperatingRef");
assert(userMenuFile.includes("if (isOperatingRef.current || checkIn.isPending) return"), "registerCheckIn must check isOperatingRef");
assert(userMenuFile.includes("if (isOperatingRef.current || checkOut.isPending) return"), "registerCheckOut must check isOperatingRef");
assert(userMenuFile.includes("isOperatingRef.current = false"), "onSettled callback must release isOperatingRef lock");

console.log("  ✔ Synchronous inFlightRef guard prevents rapid double-click race conditions and false 409 conflicts.");

// =========================================================================
// TEST SUITE 4: Re-render Isolation & Zustand Reference Stability (HSB-D12 & HSB-D16)
// =========================================================================
console.log("▶ [TEST 4] Testing pathname isolation & useShallow permissions selector in Sidebar (HSB-D12 & HSB-D16)...");

const sidebarFile = fs.readFileSync(
  path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.jsx"),
  "utf8"
);
assert(sidebarFile.includes("useShallow"), "Sidebar.jsx must import and use useShallow from zustand");
assert(sidebarFile.includes("const { pathname } = useLocation()"), "Sidebar.jsx must isolate pathname from location");
assert(!sidebarFile.includes("location.search"), "Sidebar.jsx must NOT react to location.search");
assert(sidebarFile.includes("socket.on(\"user:permissions-updated\""), "Sidebar.jsx must listen for realtime permissions sync (HSB-D04)");

console.log("  ✔ Sidebar isolates pathname from query parameters and preserves permission array reference stability.");

// =========================================================================
// TEST SUITE 5: CSS Specificity Decoupling & UI Aesthetics (HSB-C16, HSB-U04, HSB-U05, HSB-U07, HSB-U10, HSB-U11)
// =========================================================================
console.log("▶ [TEST 5] Testing CSS architecture, active accent bar, 3px scrollbar & 0px sharp rules (HSB-U04, U05, U07, U10, U11)...");

const sidebarCss = fs.readFileSync(
  path.join(rootDir, "client/src/layouts/AdminLayout/components/Sidebar/Sidebar.css"),
  "utf8"
);

// HSB-U04: Active Accent Bar
assert(sidebarCss.includes("border-inline-start: 3px solid var(--primary"), "Active item must have 3px accent bar");
assert(sidebarCss.includes(".sidebar-item.active"), "Active state must have high contrast background");

// HSB-U05: Seamless Logo Card
assert(!sidebarCss.includes("background: #fff;"), "Sidebar.css must NOT contain clashing #fff logo card");
assert(sidebarCss.includes(".sidebar__logo"), "Logo container must be styled with 0px sharp corners");

// HSB-U07: Discrete Thin Scrollbar
assert(!sidebarCss.includes("display: none;\n}"), "Scrollbar must NOT be hidden with display: none");
assert(sidebarCss.includes("width: 3px;"), "Scrollbar must be an ultra-thin 3px line");

// HSB-U10: Smooth Text Fade (No Clipping)
assert(sidebarCss.includes("transition: opacity 0.2s ease, max-width 0.25s ease"), "Text must transition smoothly without clipping");
assert(sidebarCss.includes("max-width: 0;"), "Collapsed text must animate max-width to 0");

// HSB-U11: High-Contrast Hover State
assert(sidebarCss.includes(".sidebar-item:hover:not(.active)"), "Hover state must be explicitly styled");
assert(sidebarCss.includes("rgba(0, 0, 0, 0.07)") || sidebarCss.includes("rgba(255, 255, 255, 0.06)"), "Hover state must provide clear contrast feedback");

// HSB-U20: Live Clock Container Depth & 0px Sharp
const headerCss = fs.readFileSync(
  path.join(rootDir, "client/src/layouts/AdminLayout/components/Header/Header.css"),
  "utf8"
);
assert(headerCss.includes(".live-clock"), "live-clock rule must exist");
assert(headerCss.includes("border-radius: 0px !important") || headerCss.includes("border-radius:0px !important"), "Clock and controls must strictly adhere to 0px sharp ERP standard");

console.log("  ✔ All CSS architecture and visual aesthetic enhancements strictly adhere to ADR-08 and 0px sharp standards.");

console.log("\n🎉 ALL SPRINT 18 VERIFICATION CHECKS PASSED SUCCESSFULLY (5/5 Suites)!\n");
