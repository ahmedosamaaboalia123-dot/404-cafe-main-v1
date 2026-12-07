import { lazy } from "react";
import { Navigate } from "react-router-dom";
import ProtectedRoute from "@/routes/ProtectedRoute";
import { PAGE_KEYS } from "@/modules/auth/permissions/pageKeys.js";




const LayoutAdmin = lazy(() => import("@/layouts/AdminLayout/LayoutAdmin"));


const DashboardPage = lazy(() => import("@/modules/admin/dashboard/pages/DashboardPage"));
const ProductsPage = lazy(() => import("@/modules/admin/products/pages/ProductsPage"));
const InventoryPage = lazy(() => import("@/modules/admin/inventory/pages/InventoryPage"));
const MaterialDetailsPage = lazy(() => import("@/modules/admin/inventory/pages/MaterialDetailsPage"));
const PurchasesPage = lazy(() => import("@/modules/admin/purchases/pages/PurchasesPage"));
const EmployeesPage = lazy(() => import("@/modules/admin/employees/pages/EmployeesPage"));
const EmployeeDetailsPage = lazy(() => import("@/modules/admin/employees/pages/EmployeeDetailsPage"));
const SuppliersPage = lazy(() => import("@/modules/admin/suppliers/pages/SuppliersPage"));
const SupplierDetailsPage = lazy(() => import("@/modules/admin/suppliers/pages/SupplierDetailsPage"));
const WarningsPage = lazy(() => import("@/modules/admin/warnings/pages/WarningsPage"));
const InvoicesPage = lazy(() => import("@/modules/admin/invoices/pages/InvoicesPage"));
const ReturnsPage = lazy(() => import("@/modules/admin/returns/pages/ReturnsPage"));
const DrawerPage = lazy(() => import("@/modules/admin/drawer/pages/DrawerPage"));
const FinancialReportsPage = lazy(() => import("@/modules/admin/financial-reports/pages/FinancialReportsPage"));
const OrdersHomePage = lazy(() => import("@/modules/admin/orders/pages/OrdersHomePage"));
const OnlineScreen = lazy(() => import("@/modules/admin/orders/pages/OnlineScreen"));
const TakeawayScreen = lazy(() => import("@/modules/admin/orders/pages/TakeawayScreen"));
const TablesScreen = lazy(() => import("@/modules/admin/orders/pages/TablesScreen"));
const OrderSalesPage = lazy(() => import("@/modules/admin/orders/pages/SalesPage"));
const BusyCardPage = lazy(() => import("@/modules/admin/orders/pages/BusyCardPage"));
const PreparationPage = lazy(() => import("@/modules/admin/preparation/pages/PreparationPage"));
const OrderDetailsPage = lazy(() => import("@/modules/admin/orders/pages/OrderDetailsPage"));
const OrderHistoryPage = lazy(() => import("@/modules/admin/orders/pages/OrderHistoryPage"));
const CancellationRequestsPage = lazy(() => import("@/modules/admin/orders/pages/CancellationRequestsPage"));
const TableProposalsPage = lazy(() => import("@/modules/admin/orders/pages/TableProposalsPage"));
const TableServicesPage = lazy(() => import("@/modules/admin/orders/pages/TableServicesPage"));
const TableSummaryPage = lazy(() => import("@/modules/admin/orders/pages/TableSummaryPage"));
const TableOrderTrackPage = lazy(() => import("@/modules/admin/orders/pages/TableOrderTrackPage"));
const CustomersPage = lazy(() => import("@/modules/admin/customers/pages/CustomersPage"));
const CustomerDetailsPage = lazy(() => import("@/modules/admin/customers/pages/CustomerDetailsPage"));
const MarketingMessagesPage = lazy(() => import("@/modules/admin/customers/pages/MarketingMessagesPage"));
const DelegatesPage = lazy(() => import("@/modules/admin/delegates/pages/DelegatesPage"));
const DelegateDetailsPage = lazy(() => import("@/modules/admin/delegates/pages/DelegateDetailsPage"));
const AuditPage = lazy(() => import("@/modules/admin/audit/pages/AuditPage"));
const ReviewsPage = lazy(() => import("@/modules/admin/reviews/pages/ReviewsPage"));
const RestorePanel = lazy(() => import("@/modules/admin/backup/RestorePanel"));





const adminRoutes = {


    path:"/admin",


    element:<ProtectedRoute><LayoutAdmin/></ProtectedRoute>,


    children:[


        {

            index:true,

            element:<Navigate to="/admin/dashboard" replace/>

        },
        {

            path:"dashboard",

            element:<ProtectedRoute pageKey={PAGE_KEYS.DASHBOARD}><DashboardPage/></ProtectedRoute>

        },



        {

            path:"products",

            element:<ProtectedRoute pageKey={PAGE_KEYS.PRODUCTS}><ProductsPage/></ProtectedRoute>

        },


        {

            path:"inventory",

            element:<ProtectedRoute pageKey={PAGE_KEYS.INVENTORY}><InventoryPage/></ProtectedRoute>

        },


        {

            path:"inventory/:id",

            element:<ProtectedRoute pageKey={PAGE_KEYS.INVENTORY}><MaterialDetailsPage/></ProtectedRoute>

        },


        {

            path:"warnings",

            element:<ProtectedRoute pageKey={PAGE_KEYS.WARNINGS}><WarningsPage/></ProtectedRoute>

        },


        {

            path:"invoices",

            element:<ProtectedRoute pageKey={PAGE_KEYS.ORDERS}><InvoicesPage/></ProtectedRoute>

        },


        {

            path:"purchases",

            element:<ProtectedRoute pageKey={PAGE_KEYS.PURCHASES}><PurchasesPage/></ProtectedRoute>

        },


        {

            path:"employees",

            element:<ProtectedRoute pageKey={PAGE_KEYS.EMPLOYEES} adminOnly><EmployeesPage/></ProtectedRoute>

        },


        {

            path:"employees/:id",

            element:<ProtectedRoute pageKey={PAGE_KEYS.EMPLOYEES} adminOnly><EmployeeDetailsPage/></ProtectedRoute>

        },


        {

            path:"suppliers",

            element:<ProtectedRoute pageKey={PAGE_KEYS.SUPPLIERS}><SuppliersPage/></ProtectedRoute>

        },


        {

            path:"suppliers/:id",

            element:<ProtectedRoute pageKey={PAGE_KEYS.SUPPLIERS}><SupplierDetailsPage/></ProtectedRoute>

        },


        {

            path:"returns",

            element:<ProtectedRoute pageKey={PAGE_KEYS.PURCHASE_RETURNS}><ReturnsPage/></ProtectedRoute>

        },


        {

            path:"drawer",

            element:<ProtectedRoute pageKey={PAGE_KEYS.DRAWER}><DrawerPage/></ProtectedRoute>

        },
        { path:"financial-reports", element:<ProtectedRoute pageKey={PAGE_KEYS.REPORTS}><FinancialReportsPage/></ProtectedRoute> },
        { path:"audit", element:<ProtectedRoute pageKey={PAGE_KEYS.AUDIT}><AuditPage/></ProtectedRoute> },
        { path:"reviews", element:<ProtectedRoute pageKey={PAGE_KEYS.REVIEWS}><ReviewsPage/></ProtectedRoute> },
        {
            path:"delegates",
            children: [
                { index: true, element: <ProtectedRoute pageKey={PAGE_KEYS.DELEGATES}><DelegatesPage/></ProtectedRoute> },
                { path: ":id", element: <ProtectedRoute pageKey={PAGE_KEYS.DELEGATES}><DelegateDetailsPage/></ProtectedRoute> },
            ]
        },


        {

            path:"orders",

            children: [

                { index: true, element: <ProtectedRoute pageKey={PAGE_KEYS.ORDERS}><OrdersHomePage /></ProtectedRoute> },

                { path: "online", element: <ProtectedRoute pageKey={PAGE_KEYS.ORDERS}><OnlineScreen/></ProtectedRoute> },

                { path: "takeaway", element: <ProtectedRoute pageKey={PAGE_KEYS.ORDERS}><TakeawayScreen/></ProtectedRoute> },

                { path: "tables", element: <ProtectedRoute pageKey={PAGE_KEYS.TABLES}><TablesScreen/></ProtectedRoute> },

                { path: "tables/:tableNumber", element: <ProtectedRoute pageKey={PAGE_KEYS.TABLES}><TableSummaryPage/></ProtectedRoute> },

                { path: "tables/:tableNumber/order/:orderId/track", element: <ProtectedRoute pageKey={PAGE_KEYS.TABLES}><TableOrderTrackPage/></ProtectedRoute> },

                { path: "sales/:type/:id", element: <ProtectedRoute pageKey={PAGE_KEYS.ORDERS}><OrderSalesPage /></ProtectedRoute> },

                { path: "busy/:type/:id", element: <ProtectedRoute pageKey={PAGE_KEYS.ORDERS}><BusyCardPage /></ProtectedRoute> },

                { path: "preparation", element: <ProtectedRoute pageKey={PAGE_KEYS.PREPARATION}><PreparationPage/></ProtectedRoute> },

                { path: "preparation/:orderId", element: <ProtectedRoute pageKey={PAGE_KEYS.PREPARATION}><OrderDetailsPage/></ProtectedRoute> },

                { path: "history", element: <ProtectedRoute pageKey={PAGE_KEYS.ORDERS}><OrderHistoryPage/></ProtectedRoute> },
                { path: "cancellations", element: <ProtectedRoute pageKey={PAGE_KEYS.ORDERS}><CancellationRequestsPage/></ProtectedRoute> },
                { path: "table-proposals", element: <ProtectedRoute pageKey={PAGE_KEYS.TABLES}><TableProposalsPage/></ProtectedRoute> },

                { path: "table-services", element: <ProtectedRoute pageKey={PAGE_KEYS.TABLE_SERVICES}><TableServicesPage/></ProtectedRoute> },

            ]

        },


        {

            path:"customers",

            children: [

                { index: true, element: <ProtectedRoute pageKey={PAGE_KEYS.CUSTOMERS}><CustomersPage/></ProtectedRoute> },

                { path: "marketing", element: <ProtectedRoute pageKey={PAGE_KEYS.CUSTOMERS}><MarketingMessagesPage/></ProtectedRoute> },

                { path: ":id", element: <ProtectedRoute pageKey={PAGE_KEYS.CUSTOMERS}><CustomerDetailsPage/></ProtectedRoute> },

            ]

        },

        {
            path: "backup",
            element: <ProtectedRoute pageKey={PAGE_KEYS.DASHBOARD}><RestorePanel/></ProtectedRoute>
        }


    ]


};


export default adminRoutes;

