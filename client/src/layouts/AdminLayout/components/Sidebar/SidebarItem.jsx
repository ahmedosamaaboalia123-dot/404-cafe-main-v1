import { memo } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
    Package,
    LayoutDashboard,
    AlertTriangle,
    Warehouse,
    FileText,
    BarChart3,
    User,
    Truck,
    Bike,
    RotateCcw,
    Wallet,
    ClipboardList,
    Monitor,
    LayoutGrid,
    History,
    ChefHat,
    UserPlus,
    Bell,
    ScrollText,
    Star
} from "lucide-react";
import { buildCanonicalAdminUrl } from "../../utils/urlBuilder";

/**
 * iconMap - Clean Canonical Icon Registry (HSB-C09)
 * Dead code and orphaned keys (sales, settings) removed. Strictly mapped to adminNavigation items.
 */
export const iconMap = Object.freeze({
    dashboard: LayoutDashboard,
    products: Package,
    inventory: Warehouse,
    purchases: FileText,
    employees: User,
    suppliers: Truck,
    delegates: Bike, // HSB-F07: Unique icon for delegates
    warnings: AlertTriangle,
    "purchase-returns": RotateCcw,
    drawer: Wallet,
    orders: ClipboardList,
    "orders-online": Monitor,
    "orders-tables": LayoutGrid,
    "orders-history": History,
    preparation: ChefHat,
    "table-services": Bell,
    customers: UserPlus,
    reports: BarChart3,
    audit: ScrollText, // HSB-F07: Unique icon for audit ledger
    reviews: Star, // HSB-F07: Unique icon for customer reviews
});

function SidebarItem({ item }) {
    const Icon = (item?.iconKey && iconMap[item.iconKey]) || Package;

    // HSB-D12: Isolate pathname to prevent searchParams re-render storms
    const { pathname } = useLocation();

    // HSB-S12: Deterministic Canonical URL Builder
    const resolvedPath = buildCanonicalAdminUrl(item?.path);

    // HSB-F09 & HSB-D20: Exact matching for root/dashboard and prefix matching for subroutes
    const isExact = resolvedPath === "/admin" || resolvedPath === "/admin/dashboard";
    const isSynchronousActive = isExact
        ? (pathname === "/admin" || pathname === "/admin/dashboard")
        : (pathname === resolvedPath || pathname.startsWith(`${resolvedPath}/`));

    return (
        <NavLink
            to={resolvedPath}
            end={isExact}
            title={item?.pageName || ""}
            aria-label={item?.pageName || "صفحة"}
            aria-current={isSynchronousActive ? "page" : undefined}
            // HSB-D20: Immediate synchronous active matching eliminates active class flash
            className={({ isActive }) => (isActive || isSynchronousActive ? "sidebar-item active" : "sidebar-item")}
        >
            <Icon className="sidebar-item__icon" aria-hidden="true" />
            <span className="sidebar-item__text">{item?.pageName || ""}</span>
        </NavLink>
    );
}

export default memo(SidebarItem);
