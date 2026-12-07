import mongoose from 'mongoose';
import { toDecimal128 } from '../../platform/database/decimal.js';

/**
 * DRW-S22: Hermetic Mock Port Factory for Isolated Module Testing
 */
export function createMockShift(overrides = {}) {
  const shiftId = overrides._id || new mongoose.Types.ObjectId();
  return {
    _id: shiftId,
    shiftNo: overrides.shiftNo || 'SH-000001',
    drawerKey: overrides.drawerKey || 'CAFE_MAIN_DRAWER',
    locationId: overrides.locationId || 'MAIN_BRANCH',
    scopeType: overrides.scopeType || 'BRANCH',
    scopeId: overrides.scopeId || new mongoose.Types.ObjectId(),
    status: overrides.status || 'OPEN',
    currency: overrides.currency || 'EGP',
    openingBalance: toDecimal128(overrides.openingBalance || '500.00'),
    totalCashIn: toDecimal128(overrides.totalCashIn || '0.00'),
    totalCashOut: toDecimal128(overrides.totalCashOut || '0.00'),
    netCashMovement: toDecimal128(overrides.netCashMovement || '0.00'),
    expectedClosingBalance: toDecimal128(overrides.expectedClosingBalance || '500.00'),
    actualClosingBalance: overrides.actualClosingBalance ? toDecimal128(overrides.actualClosingBalance) : null,
    transactionCount: overrides.transactionCount || 0,
    openedAt: overrides.openedAt || new Date(),
    openedBy: overrides.openedBy || new mongoose.Types.ObjectId(),
    version: overrides.version || 1,
    markModified: overrides.markModified || (() => {}),
    save: overrides.save || (async function () { this.version = (this.version || 0) + 1; return this; })
  };
}

export function createMockTransaction(overrides = {}) {
  const direction = overrides.direction || 'IN';
  const amount = toDecimal128(overrides.amount || '100.00');
  const balanceBefore = overrides.balanceBefore ? toDecimal128(overrides.balanceBefore) : toDecimal128('500.00');
  const balanceAfter = overrides.balanceAfter
    ? toDecimal128(overrides.balanceAfter)
    : direction === 'IN'
      ? toDecimal128('600.00')
      : toDecimal128('400.00');

  return {
    _id: overrides._id || new mongoose.Types.ObjectId(),
    shiftId: overrides.shiftId || new mongoose.Types.ObjectId(),
    sequenceNo: overrides.sequenceNo || 1,
    direction,
    paymentMethod: overrides.paymentMethod || 'CASH',
    accountingClass: overrides.accountingClass || 'MANUAL',
    sourceType: overrides.sourceType || 'MANUAL',
    amount,
    balanceBefore,
    balanceAfter,
    description: overrides.description || 'حركة تجريبية',
    recordedAt: overrides.recordedAt || new Date(),
    ...overrides
  };
}

export function createMockDrawerPorts(options = {}) {
  const activeShift = options.shift !== undefined ? options.shift : createMockShift();
  const transactionsStore = [...(options.transactions || [])];
  const alertsStore = [...(options.alerts || [])];

  const mockStartSession = async () => ({
    withTransaction: async (fn) => fn(),
    endSession: async () => {}
  });

  const mockModels = {
    CashDrawerShift: {
      findOne: (query = {}) => {
        if (!activeShift) return null;
        if (query.status && activeShift.status !== query.status) return null;
        if (query.version !== undefined && activeShift.version !== query.version) return null;
        return {
          ...activeShift,
          session: async () => activeShift,
          sort: () => ({ lean: async () => activeShift })
        };
      },
      findById: (id) => ({
        ...activeShift,
        lean: async () => activeShift,
        session: async () => activeShift
      }),
      exists: (query) => {
        const matches = Boolean(activeShift && (!query.status?.$in || query.status.$in.includes(activeShift.status)));
        return {
          session: async () => matches,
          then: (res) => res(matches)
        };
      },
      create: async (docs) => docs.map((d) => ({ _id: new mongoose.Types.ObjectId(), ...d }))
    },
    CashDrawerTransaction: {
      find: (filter = {}) => ({
        sort: () => ({
          limit: () => ({
            lean: async () => transactionsStore
          }),
          skip: () => ({
            limit: () => ({
              lean: async () => transactionsStore
            })
          }),
          lean: async () => transactionsStore
        }),
        lean: async () => transactionsStore,
        session: () => ({ lean: async () => transactionsStore })
      }),
      findById: (id) => {
        const doc = transactionsStore.find((t) => t._id?.toString() === id?.toString()) || null;
        return {
          lean: async () => doc,
          session: () => ({ lean: async () => doc }),
          then: (resolve) => resolve(doc)
        };
      },
      findOne: (query = {}) => {
        const findMatch = () =>
          transactionsStore.find((t) => {
            if (query.shiftId && t.shiftId?.toString() !== query.shiftId?.toString()) return false;
            if (query.operationRequestId && t.operationRequestId !== query.operationRequestId) return false;
            if (query.sourceType && t.sourceType !== query.sourceType) return false;
            if (query.sourceId && t.sourceId !== query.sourceId) return false;
            return true;
          }) || null;
        return {
          session: () => ({
            lean: async () => findMatch(),
            then: (resolve) => resolve(findMatch())
          }),
          lean: async () => findMatch(),
          then: (resolve) => resolve(findMatch())
        };
      },
      countDocuments: async () => transactionsStore.length,
      create: async (docs) => {
        const created = docs.map((d) => ({ _id: new mongoose.Types.ObjectId(), ...d }));
        transactionsStore.push(...created);
        return created;
      }
    },
    DrawerShiftAlert: {
      find: () => ({
        sort: () => ({
          limit: () => ({
            lean: async () => alertsStore
          }),
          skip: () => ({
            limit: () => ({
              lean: async () => alertsStore
            })
          }),
          lean: async () => alertsStore
        })
      }),
      countDocuments: async () => alertsStore.length
    }
  };

  return {
    drawerModels: mockModels,
    startSession: mockStartSession,
    ordersPort: {
      hasUnsettledShiftOrders: async () => options.hasUnsettledOrders ?? false
    },
    tablesPort: {
      hasActiveOccupiedTables: async () => options.hasOccupiedTables ?? false
    },
    skipEvents: true
  };
}
