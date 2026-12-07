import {
  appendOrderItems,
  cancelOrderItem,
  cancelWholeOrder,
  completeTableOrder,
  confirmNewOrder,
  getOrderForPayment
} from '../orders/order.public-service.js';
import { collectCash, collectCard } from '../payments/payment.public-service.js';
import { finalizeInvoice } from '../invoices/invoice.public-service.js';

export const defaultTablesPorts = Object.freeze({
  orders: {
    confirm: confirmNewOrder,
    append: appendOrderItems,
    cancelWhole: cancelWholeOrder,
    cancelItem: cancelOrderItem,
    completeTable: completeTableOrder,
    getOrderForPayment
  },
  payments: {
    collect: collectCash,
    collectCash,
    collectCard
  },
  invoices: {
    finalize: finalizeInvoice
  }
});

export const createTablesOutboundPort = (service = {}) =>
  Object.freeze({
    openOrder: service.openTableOrder,
    closeSession: service.closeTableSession,
    transferSession: service.transferTableSession,
    voidItem: service.voidTableOrderItem,
    cancelSession: service.cancelTableSession,
    reopenSession: service.reopenTableSession
  });
