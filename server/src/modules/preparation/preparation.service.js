import {
  executeKdsScreenFacetQuery,
  getItemBatchSummary,
  getPreparationDashboard,
  getPreparationDeltaUpdates,
  getPreparationOrderDetails,
  getPreparationScreen,
  getStationsHealth,
  recordStationHeartbeat
} from './preparation.queries.js';
import {
  markOrderItemReady as defaultMarkOrderItemReady,
  markWholeOrderReady as defaultMarkWholeOrderReady,
  revertOrderItemToPreparing as defaultRevertOrderItemToPreparing,
  revertWholeOrderToPreparing as defaultRevertWholeOrderToPreparing
} from '../orders/order.public-service.js';

/**
 * PRP-S02: Hexagonal Domain Service Facade for Preparation / Kitchen Display System
 */
export class PreparationService {
  constructor(dependencies = {}) {
    this.ordersPort = dependencies.ordersPort ?? {
      markOrderItemReady: defaultMarkOrderItemReady,
      markWholeOrderReady: defaultMarkWholeOrderReady,
      revertOrderItemToPreparing: defaultRevertOrderItemToPreparing,
      revertWholeOrderToPreparing: defaultRevertWholeOrderToPreparing
    };
    this.context = dependencies.serviceContext ?? dependencies;
  }

  async getDashboard(context = {}) {
    return getPreparationDashboard({ ...this.context, ...context });
  }

  async getScreen(filters = {}, context = {}) {
    return getPreparationScreen(filters, { ...this.context, ...context });
  }

  async getOrderDetails(orderId, context = {}) {
    return getPreparationOrderDetails(orderId, { ...this.context, ...context });
  }

  async getBatchSummary(filters = {}, context = {}) {
    return getItemBatchSummary(filters, { ...this.context, ...context });
  }

  async getDeltaUpdates(sinceSequence = 0, context = {}) {
    return getPreparationDeltaUpdates(sinceSequence, { ...this.context, ...context });
  }

  async markItemReady(itemId, body = {}, context = {}) {
    return this.ordersPort.markOrderItemReady(itemId, body, { ...this.context, ...context });
  }

  async markWholeReady(orderId, body = {}, context = {}) {
    return this.ordersPort.markWholeOrderReady(orderId, body, { ...this.context, ...context });
  }

  async revertItemReady(itemId, body = {}, context = {}) {
    return this.ordersPort.revertOrderItemToPreparing(itemId, body, { ...this.context, ...context });
  }

  async revertWholeReady(orderId, body = {}, context = {}) {
    return this.ordersPort.revertWholeOrderToPreparing(orderId, body, { ...this.context, ...context });
  }

  recordHeartbeat(station, data = {}) {
    return recordStationHeartbeat(station, data);
  }

  getStationsHealth() {
    return getStationsHealth();
  }
}

/**
 * PRP-S04: External Preparation Port for cross-module consumption (Delivery, Tables, Orders)
 */
export function createPreparationPort(serviceOrDependencies = {}) {
  const service =
    serviceOrDependencies instanceof PreparationService
      ? serviceOrDependencies
      : new PreparationService(serviceOrDependencies);

  return Object.freeze({
    getDashboard: (ctx) => service.getDashboard(ctx),
    getScreen: (filters, ctx) => service.getScreen(filters, ctx),
    getOrderDetails: (id, ctx) => service.getOrderDetails(id, ctx),
    getBatchSummary: (filters, ctx) => service.getBatchSummary(filters, ctx),
    getDeltaUpdates: (sinceSeq, ctx) => service.getDeltaUpdates(sinceSeq, ctx),
    markItemReady: (id, body, ctx) => service.markItemReady(id, body, ctx),
    markWholeReady: (id, body, ctx) => service.markWholeReady(id, body, ctx),
    revertItemReady: (id, body, ctx) => service.revertItemReady(id, body, ctx),
    revertWholeReady: (id, body, ctx) => service.revertWholeReady(id, body, ctx),
    getStationsHealth: () => service.getStationsHealth()
  });
}
