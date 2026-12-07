import { redactSensitive } from '../../platform/observability/redact.js';

/**
 * AUD-S15: Pure Order Audit Snapshot DTO Builder
 * Freezes order state at the precise moment of an audit event,
 * guaranteeing that subsequent changes to order schema or records never alter past audit snapshots.
 */
export function buildOrderAuditSnapshot(order, context = {}) {
  if (!order || typeof order !== 'object') {
    return null;
  }

  // Unwrap Mongoose document if present
  const raw = typeof order.toObject === 'function' ? order.toObject() : { ...order };

  const orderId = raw._id ? String(raw._id) : (raw.id ? String(raw.id) : '');
  const orderNo = raw.orderNo ?? raw.dailyOrderNo ?? null;
  const orderType = raw.orderType || raw.type || 'DINE_IN';
  const status = raw.status || 'PENDING';
  const paymentStatus = raw.paymentStatus || 'UNPAID';
  const paymentMethod = raw.paymentMethod || null;

  // Table Snapshot
  let table = null;
  if (raw.table) {
    if (typeof raw.table === 'object') {
      table = {
        id: raw.table._id ? String(raw.table._id) : (raw.table.id ? String(raw.table.id) : ''),
        name: raw.table.name || raw.tableName || null,
        number: raw.table.number ?? null,
        zone: raw.table.zone || null
      };
    } else {
      table = { id: String(raw.table), name: raw.tableName || null, number: null, zone: null };
    }
  }

  // Customer Snapshot
  let customer = null;
  if (raw.customer || raw.customerName) {
    if (typeof raw.customer === 'object') {
      customer = {
        id: raw.customer._id ? String(raw.customer._id) : (raw.customer.id ? String(raw.customer.id) : null),
        name: raw.customer.name || raw.customerName || null,
        phone: raw.customer.phone || null
      };
    } else {
      customer = {
        id: raw.customer ? String(raw.customer) : null,
        name: raw.customerName || null,
        phone: raw.customerPhone || null
      };
    }
  }

  // Items Snapshot
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items = rawItems.map((item) => {
    const rawItem = typeof item.toObject === 'function' ? item.toObject() : item;
    const productId = rawItem.productId ? String(rawItem.productId) : (rawItem.product ? String(rawItem.product) : '');
    const name = rawItem.name || rawItem.nameAr || rawItem.productName || 'صنف';
    const quantity = Number(rawItem.quantity) || 1;
    const unitPrice = Number(rawItem.unitPrice ?? rawItem.price) || 0;
    const total = Number(rawItem.total ?? rawItem.totalPrice ?? (quantity * unitPrice)) || 0;

    const addons = Array.isArray(rawItem.addons)
      ? rawItem.addons.map((addon) => ({
          id: addon.id ? String(addon.id) : (addon._id ? String(addon._id) : ''),
          name: addon.name || addon.nameAr || '',
          price: Number(addon.price) || 0
        }))
      : [];

    return {
      productId,
      name,
      quantity,
      unitPrice,
      addons,
      notes: rawItem.notes || '',
      total
    };
  });

  // Financials
  const subtotal = Number(raw.subtotal ?? raw.subTotal) || 0;
  const tax = Number(raw.tax ?? raw.taxAmount) || 0;
  const discount = Number(raw.discount ?? raw.discountAmount) || 0;
  const serviceFee = Number(raw.serviceFee ?? raw.serviceCharge) || 0;
  const tip = Number(raw.tip ?? raw.tips) || 0;
  const total = Number(raw.total ?? raw.totalAmount) || 0;
  const paidAmount = Number(raw.paidAmount) || 0;
  const changeAmount = Number(raw.changeAmount) || 0;

  const financials = {
    subtotal,
    tax,
    discount,
    serviceFee,
    tip,
    total,
    paidAmount,
    changeAmount
  };

  // Cashier / Staff Snapshot
  let cashier = null;
  if (raw.cashier || raw.creator || context.actor) {
    const actorRef = raw.cashier || raw.creator || context.actor;
    if (typeof actorRef === 'object') {
      cashier = {
        id: actorRef.id ? String(actorRef.id) : (actorRef._id ? String(actorRef._id) : ''),
        name: actorRef.name || null,
        roleName: actorRef.roleName || null,
        employeeCode: actorRef.employeeCode || null
      };
    } else {
      cashier = { id: String(actorRef), name: null, roleName: null, employeeCode: null };
    }
  }

  const snapshot = {
    orderId,
    orderNo,
    orderType,
    status,
    paymentStatus,
    paymentMethod,
    table,
    customer,
    items,
    financials,
    cashier,
    openedAt: raw.openedAt || raw.createdAt || null,
    closedAt: raw.closedAt || null,
    snapshotTakenAt: new Date().toISOString()
  };

  return redactSensitive(snapshot);
}
