export const tableDto = (table) => ({
  id: String(table._id),
  tableNumber: table.tableNumber,
  capacity: table.capacity ?? 4,
  section: table.section ?? 'MAIN',
  locationZone: table.locationZone ?? table.section ?? 'MAIN',
  isReserved: Boolean(table.isReserved),
  reservedFor: table.reservedFor ?? table.reservationDetails?.customerName ?? null,
  reservedUntil: table.reservedUntil ?? null,
  reservationNotes: table.reservationNotes ?? table.reservationDetails?.notes ?? null,
  reservationDetails: table.reservationDetails
    ? {
        customerName: table.reservationDetails.customerName,
        customerPhone: table.reservationDetails.customerPhone,
        guestCount: table.reservationDetails.guestCount,
        reservedAt: table.reservationDetails.reservedAt,
        notes: table.reservationDetails.notes
      }
    : null,
  outOfService: table.outOfService,
  outOfServiceReason: table.outOfServiceReason ?? null,
  version: table.version ?? 0
});

export const sessionDto = (session) => ({
  id: String(session._id),
  sessionNumber: session.sessionNumber,
  tableId: String(session.tableId),
  tableNumber: session.tableNumber,
  guestCount: session.guestCount ?? 1,
  actualGuestCount: session.actualGuestCount ?? session.guestCount ?? 1,
  customerPhone: session.customerPhone ?? null,
  customerId: session.customerId ? String(session.customerId) : null,
  transferredFromTableId: session.transferredFromTableId
    ? String(session.transferredFromTableId)
    : null,
  transferredAt: session.transferredAt ?? null,
  transferHistory: (session.transferHistory || []).map((t) => ({
    fromTableId: String(t.fromTableId),
    toTableId: String(t.toTableId),
    transferredAt: t.transferredAt,
    reason: t.reason ?? null
  })),
  status: session.status,
  activeOrderId: session.activeOrderId ? String(session.activeOrderId) : null,
  openedBy: session.openedBy ? String(session.openedBy) : null,
  openedAt: session.openedAt,
  closedAt: session.closedAt ?? null,
  closedBy: session.closedBy ? String(session.closedBy) : null,
  cancelReason: session.cancelReason ?? null,
  turnoverDurationMinutes: session.turnoverDurationMinutes ?? null,
  version: session.version ?? 0
});
