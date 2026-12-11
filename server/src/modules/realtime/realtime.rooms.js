export const ADMIN_ROOM_PERMISSIONS = Object.freeze({
  'admin:orders': 'orders.read',
  'admin:inventory': 'inventory.read',
  'admin:purchases': 'purchases.read',
  'admin:purchase-returns': 'purchase-returns.read',
  'admin:preparation': 'preparation.read',
  'admin:preparation:barista': 'preparation.read',
  'admin:preparation:kitchen': 'preparation.read',
  'admin:preparation:bakery': 'preparation.read',
  'kds:all': 'preparation.read',
  'kds:barista': 'preparation.read',
  'kds:kitchen': 'preparation.read',
  'kds:bakery': 'preparation.read',
  'admin:table-services': 'table-services.read',
  'admin:table-proposals': 'table-proposals.read',
  'admin:drawer': 'drawer.read',
  'admin:tables': 'tables.read',
  'admin:employees': 'employees.read',
  'admin:customers': 'customers.read',
  'admin:suppliers': 'suppliers.read',
  'admin:warnings': 'warnings.read',
  'admin:audit': 'audit.read',
  'audit:stream': 'audit.read'
});

export const AGGREGATE_PERMISSIONS = Object.freeze({
  RawMaterial: 'inventory.read',
  RawMaterialBatch: 'inventory.read',
  InventoryMovement: 'inventory.read',
  InventoryAllocation: 'inventory.read',
  PurchaseGroup: 'purchases.read',
  PurchaseItem: 'purchases.read',
  SupplierPurchaseInvoice: 'purchases.read',
  PurchaseReturn: 'purchases.read',
  Order: 'orders.read',
  OrderItem: 'orders.read',
  OrderPayment: 'payments.read',
  InvoiceSnapshot: 'invoices.read',
  CustomerOrder: 'orders.read',
  CustomerOrderExperience: 'orders.read',
  CustomerProfile: 'customers.read',
  DeliveryAssignment: 'delivery.manage',
  TableSession: 'tables.read',
  Table: 'tables.read',
  TableOrderProposal: 'table-proposals.read',
  TableServiceRequest: 'table-services.read',
  Customer: 'customers.read',
  OrderReview: 'reviews.read',
  OrderCancellationRequest: 'order-cases.read',
  CashDrawerShift: 'drawer.read',
  DrawerShiftAlert: 'drawer.read',
  CashDrawerTransaction: 'drawer.read',
  Supplier: 'suppliers.read',
  SupplierAccount: 'suppliers.read',
  Employee: 'employees.permissions.manage',
  EmployeeDevice: 'employees.permissions.manage',
  Role: 'employees.permissions.manage',
  AttendanceRecord: 'attendance.read',
  Delegate: 'delegates.read',
  AuditEvent: 'audit.read'
});

const payloadOrderId = (payload) => (payload?.orderId ? String(payload.orderId) : null);

export function resolveEventRooms(event) {
  const payload = event.payloadSafe ?? {};
  const orderId = payloadOrderId(payload);
  const rooms = new Set();
  const fallback = `aggregate:${event.aggregateType}:${event.aggregateId}`;
  switch (event.aggregateType) {
    case 'RawMaterial':
      rooms.add('admin:inventory');
      if (event.aggregateId) rooms.add(`material:${event.aggregateId}`);
      break;
    case 'RawMaterialBatch':
      rooms.add('admin:inventory');
      if (payload.materialId) rooms.add(`material:${payload.materialId}`);
      break;
    case 'PurchaseGroup':
    case 'PurchaseItem':
    case 'SupplierPurchaseInvoice':
      rooms.add('admin:purchases');
      if (payload.supplierId) rooms.add(`supplier:${payload.supplierId}`);
      break;
    case 'PurchaseReturn':
      rooms.add('admin:purchases');
      rooms.add('admin:purchase-returns');
      rooms.add('admin:inventory');
      rooms.add('admin:suppliers');
      rooms.add('admin:warnings');
      if (payload.supplierId) {
        rooms.add(`supplier:${payload.supplierId}`);
        rooms.add(`aggregate:Supplier:${payload.supplierId}`);
      }
      if (Array.isArray(payload.affectedMaterials)) {
        for (const matId of payload.affectedMaterials) {
          if (matId) rooms.add(`material:${matId}`);
        }
      }
      break;
    case 'InventoryMovement':
    case 'InventoryAllocation':
      rooms.add('admin:inventory');
      if (payload.materialId) rooms.add(`material:${payload.materialId}`);
      break;
    case 'Order':
    case 'OrderItem':
      if (orderId) rooms.add(`order:${orderId}`);
      rooms.add('admin:orders');
      rooms.add('admin:preparation');
      rooms.add('kds:all');
      break;
    case 'OrderPayment':
    case 'InvoiceSnapshot':
    case 'CustomerOrder':
    case 'OrderCancellationRequest':
      if (orderId) rooms.add(`order:${orderId}`);
      rooms.add('admin:orders');
      break;
    case 'OrderReview':
      if (orderId) rooms.add(`order:${orderId}`);
      rooms.add('admin:orders');
      break;
    case 'CustomerProfile':
      rooms.add('admin:customers');
      break;
    case 'Delegate':
      rooms.add('admin:orders');
      break;
    case 'DeliveryAssignment':
      if (orderId) rooms.add(`order:${orderId}`);
      rooms.add('admin:orders');
      break;
    case 'Table':
      if (payload.tableNumber !== undefined && payload.tableNumber !== null)
        rooms.add(`table:${payload.tableNumber}`);
      rooms.add('admin:tables');
      break;
    case 'TableSession':
      if (payload.tableNumber !== undefined && payload.tableNumber !== null)
        rooms.add(`table:${payload.tableNumber}`);
      rooms.add('admin:orders');
      rooms.add('admin:tables');
      break;
    case 'TableOrderProposal':
      if (payload.tableNumber !== undefined && payload.tableNumber !== null)
        rooms.add(`table:${payload.tableNumber}`);
      if (payload.guestSessionId) rooms.add(`guest-session:${payload.guestSessionId}`);
      rooms.add('admin:table-proposals');
      break;
    case 'TableServiceRequest':
      if (payload.tableNumber !== undefined && payload.tableNumber !== null)
        rooms.add(`table:${payload.tableNumber}`);
      rooms.add('admin:table-services');
      break;
    case 'CashDrawerShift':
    case 'DrawerShiftAlert':
    case 'CashDrawerTransaction':
      rooms.add('admin:drawer');
      break;
    case 'Supplier':
      rooms.add('admin:suppliers');
      if (event.aggregateId) {
        rooms.add(`supplier:${event.aggregateId}`);
        rooms.add(`aggregate:Supplier:${event.aggregateId}`);
      }
      break;
    case 'SupplierAccount':
      rooms.add('admin:suppliers');
      if (payload.supplierId) {
        rooms.add(`supplier:${payload.supplierId}`);
        rooms.add(`aggregate:Supplier:${payload.supplierId}`);
      }
      break;
    case 'Employee':
    case 'EmployeeDevice':
      rooms.add('admin:employees');
      break;
    case 'AuditEvent':
      rooms.add('admin:audit');
      rooms.add('audit:stream');
      break;
    default:
      break;
  }
  rooms.add(fallback);
  return [...rooms];
}

export function isRoomAllowed(room, identity) {
  if (typeof room !== 'string' || !identity || room.length > 200) return false;
  if (identity.kind === 'public') return Array.isArray(identity.rooms) && identity.rooms.includes(room);
  if (identity.kind !== 'employee') return false;
  const perms = identity.permissions ?? [];
  const has = (...keys) => keys.some(key => typeof key === 'string' && (perms.includes('*') || perms.includes(key)));
  if (identity.actorId && room === `employee:${identity.actorId}`) return true;
  const parts = room.split(':');
  if (parts.length === 2 && parts[1]) {
    if (parts[0] === 'order') return has('orders.read', 'orders.manage');
    if (parts[0] === 'table') return has('tables.read', 'tables.manage');
    if (parts[0] === 'material') return has('inventory.read');
    if (parts[0] === 'supplier') return has('suppliers.read');
    if (parts[0] === 'guest-session') return has('tables.read');
    if (parts[0] === 'customer-session') return has('customers.read');
  }
  if (room === 'admin:tables') return has('tables.read', 'tables.manage', 'orders.read', 'orders.manage');
  if (room === 'admin:purchases') return has('purchases.read', 'purchase-returns.read');
  if (Object.hasOwn(ADMIN_ROOM_PERMISSIONS, room)) return has(ADMIN_ROOM_PERMISSIONS[room]);
  if (parts.length === 3 && parts[0] === 'aggregate' && parts[2] && Object.hasOwn(AGGREGATE_PERMISSIONS, parts[1])) {
    if (parts[1] === 'PurchaseReturn') return has('purchases.read', 'purchase-returns.read');
    return has(AGGREGATE_PERMISSIONS[parts[1]]);
  }
  return false;
}

const PUBLIC_AGGREGATES = new Set([
  'Order', 'OrderItem', 'CustomerOrder', 'Table', 'TableSession',
  'TableOrderProposal', 'TableServiceRequest'
]);

export function isEventAllowedForRoom(event, room, identity) {
  if (!isRoomAllowed(room, identity) || !resolveEventRooms(event).includes(room)) return false;
  if (identity.kind === 'public') return PUBLIC_AGGREGATES.has(event.aggregateType);
  const required = AGGREGATE_PERMISSIONS[event.aggregateType];
  if (!required) return false;
  const permissions = identity.permissions ?? [];
  return permissions.includes('*') || permissions.includes(required);
}
