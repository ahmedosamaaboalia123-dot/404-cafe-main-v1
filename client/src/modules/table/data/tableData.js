// Fake/demo table dine-in orders removed. Table orders are now fetched from the
// backend (GET /table-sessions/:n/active-order) and saved client-side only after
// being created.
export const INITIAL_TABLE_ORDERS = [];

// Physical table layout of the cafe (real configuration, not order data).
// TBL-U15: Dynamic table fetching support from live API with resilient fallback layout.
export const AVAILABLE_TABLES = [
  { number: 1, capacity: 2, section: "الصالة الداخلية - الطابق الأرضي" },
  { number: 2, capacity: 2, section: "الصالة الداخلية - الطابق الأرضي" },
  { number: 3, capacity: 4, section: "الصالة الداخلية - الطابق الأرضي" },
  { number: 4, capacity: 4, section: "الصالة الداخلية - الطابق الأرضي" },
  { number: 5, capacity: 4, section: "الصالة الداخلية - الطابق الأرضي" },
  { number: 6, capacity: 4, section: "الصالة الداخلية - الطابق الأرضي" },
  { number: 7, capacity: 2, section: "الصالة الداخلية - الطابق الأرضي" },
  { number: 8, capacity: 6, section: "الصالة الداخلية - الطابق الأرضي" },
  { number: 9, capacity: 6, section: "الصالة الداخلية - الطابق الأرضي" },
  { number: 10, capacity: 8, section: "الصالة الداخلية - الطابق الأرضي" },
  { number: 11, capacity: 4, section: "التراس الخارجي" },
  { number: 12, capacity: 4, section: "التراس الخارجي" },
  { number: 13, capacity: 4, section: "التراس الخارجي" },
  { number: 14, capacity: 2, section: "التراس الخارجي" },
  { number: 15, capacity: 2, section: "التراس الخارجي" },
  { number: 16, capacity: 4, section: "التراس الخارجي" },
  { number: 17, capacity: 4, section: "التراس الخارجي" },
  { number: 18, capacity: 6, section: "التراس الخارجي" },
  { number: 19, capacity: 1, section: "ركن المذاكرة والعمل - صالة داخلية" },
  { number: 20, capacity: 2, section: "ركن المذاكرة والعمل - صالة داخلية" },
];

export async function fetchLiveTables() {
  try {
    const { appConfig } = await import("@/app/config");
    const hasAdminToken = typeof window !== "undefined" && Boolean(window.localStorage?.getItem(appConfig.tokenKey));
    if (!hasAdminToken) {
      return AVAILABLE_TABLES;
    }
    const { ordersApi } = await import("../../admin/orders/api/orders.api");
    const board = await ordersApi.tablesBoard();
    if (Array.isArray(board?.tables) && board.tables.length > 0) {
      return board.tables.map((t) => ({
        number: t.tableNumber,
        capacity: t.capacity || 4,
        section:
          t.section === "TERRACE"
            ? "التراس الخارجي"
            : t.section === "FAMILY"
            ? "قسم عائلات"
            : t.section === "VIP"
            ? "غرفة VIP"
            : "الصالة الداخلية - الطابق الأرضي",
        outOfService: Boolean(t.outOfService)
      }));
    }
  } catch {
    // Fallback to AVAILABLE_TABLES on unauthenticated public client or network error
  }
  return AVAILABLE_TABLES;
}