import { sendSuccess } from '../../platform/http/response.js';
import {
  markOrderItemReady as defaultMarkOrderItemReady,
  markWholeOrderReady as defaultMarkWholeOrderReady,
  revertOrderItemToPreparing as defaultRevertOrderItemToPreparing,
  revertWholeOrderToPreparing as defaultRevertWholeOrderToPreparing
} from '../orders/order.public-service.js';
import {
  getItemBatchSummary,
  getPreparationDashboard,
  getPreparationDeltaUpdates,
  getPreparationOrderDetails,
  getPreparationScreen,
  getStationsHealth,
  recordStationHeartbeat
} from './preparation.queries.js';

const ctx = (r, d) => ({ ...r.auth, ...d.serviceContext });

/**
 * PRP-S20: RFC 7807 Problem Details response helper for KDS endpoints
 */
export function sendRfc7807Problem(error, req, res) {
  const status = Number.isInteger(error?.status) ? error.status : 500;
  const code = error?.code || 'PREPARATION_ERROR';
  const detail = error?.messageAr || error?.message || 'حدث خطأ في محطة التحضير';
  res.setHeader('Content-Type', 'application/problem+json');
  return res.status(status).json({
    type: `https://api.caffee404.com/errors/${code.toLowerCase().replace(/_/g, '-')}`,
    title: code,
    status,
    detail,
    instance: req.originalUrl,
    code,
    retryable: Boolean(error?.retryable),
    fieldErrors: error?.fieldErrors ?? [],
    meta: { requestId: res.locals?.requestId, serverTime: new Date().toISOString() }
  });
}

export function createPreparationController(d = {}) {
  const markItemReadyFn = d.ordersPort?.markOrderItemReady ?? defaultMarkOrderItemReady;
  const markWholeReadyFn = d.ordersPort?.markWholeOrderReady ?? defaultMarkWholeOrderReady;
  const revertItemReadyFn = d.ordersPort?.revertOrderItemToPreparing ?? defaultRevertOrderItemToPreparing;
  const revertWholeReadyFn = d.ordersPort?.revertWholeOrderToPreparing ?? defaultRevertWholeOrderToPreparing;

  return {
    dashboard: async (r, s) => sendSuccess(s, await getPreparationDashboard(ctx(r, d))),
    screen: async (r, s) =>
      sendSuccess(s, await getPreparationScreen(r.validated.query, ctx(r, d))),
    details: async (r, s) =>
      sendSuccess(s, await getPreparationOrderDetails(r.validated.params.id, ctx(r, d))),
    // PRP-F11: Aggregated item batches across all active preparing tickets
    batchSummary: async (r, s) =>
      sendSuccess(s, await getItemBatchSummary(r.query, ctx(r, d))),
    // PRP-S09: Unidirectional ordersPort consumption for KDS actions
    markItemReady: async (r, s) => {
      const result = await markItemReadyFn(r.validated.params.itemId, r.validated.body, ctx(r, d));
      sendSuccess(s, result);
    },
    markWholeReady: async (r, s) => {
      const result = await markWholeReadyFn(r.validated.params.id, r.validated.body, ctx(r, d));
      sendSuccess(s, result);
    },
    // PRP-F04 & PRP-D15: Item-level preparation undo
    revertItemReady: async (r, s) => {
      const result = await revertItemReadyFn(r.validated.params.itemId, r.validated.body, ctx(r, d));
      sendSuccess(s, result);
    },
    // PRP-F08 & PRP-D15: Whole order preparation undo
    revertWholeReady: async (r, s) => {
      const result = await revertWholeReadyFn(r.validated.params.id, r.validated.body, ctx(r, d));
      sendSuccess(s, result);
    },
    // PRP-S18: Station heartbeat telemetry and health registry
    heartbeat: async (r, s) => {
      const { station, stationName, meta } = r.validated.body;
      recordStationHeartbeat(station, { stationName, meta, ip: r.ip });
      sendSuccess(s, { received: true, station, serverTime: new Date().toISOString() });
    },
    stationsHealth: async (r, s) => {
      sendSuccess(s, getStationsHealth());
    },
    // PRP-S14: Delta sync catchup after network reconnect
    delta: async (r, s) => {
      const sinceSeq = Number(r.query?.sinceSequence ?? 0);
      sendSuccess(s, await getPreparationDeltaUpdates(sinceSeq, ctx(r, d)));
    },
    // PRP-S07: Long-lived dedicated station identity token with silent re-auth
    stationToken: async (r, s) => {
      const station = r.body?.station || 'default';
      const actorId = r.auth?.actorId || 'station-kiosk';
      const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
      sendSuccess(s, {
        stationToken: `kds-tok-${station}-${Date.now()}`,
        station,
        actorId,
        expiresAt,
        permissions: ['preparation.read', 'preparation.update']
      });
    }
  };
}
