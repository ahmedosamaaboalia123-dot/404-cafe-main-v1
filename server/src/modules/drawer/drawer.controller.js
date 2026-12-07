import { sendCreated, sendSuccess } from '../../platform/http/response.js';
import {
  getDrawerScreen,
  getMovementPrintData,
  getPrintData,
  getShift,
  getShiftFinancialKpis,
  listShifts,
  listShiftTransactions,
  listShiftAlerts
} from './drawer.queries.js';
import {
  closeShift,
  createManualMovement,
  openShift,
  shiftDto,
  transactionDto
} from './drawer.service.js';
import { buildDrawerKickBuffer } from './drawer-receipt.adapter.js';

const c = (r, d) => ({
  ...r.auth,
  ...d?.serviceContext,
  ordersPort: d?.serviceContext?.ordersPort,
  tablesPort: d?.serviceContext?.tablesPort,
  operationRequestId: r.operationRequestId
});

const canViewExpected = (auth) => Boolean(
  auth?.isRootAdmin ||
  auth?.role === 'Admin' ||
  auth?.role === 'Manager' ||
  auth?.role === 'Supervisor' ||
  auth?.permissions?.includes?.('*') ||
  auth?.permissions?.includes?.('drawer.manage') ||
  auth?.permissions?.includes?.('drawer.view_reconciliation') ||
  auth?.permissions?.includes?.('employees.permissions.manage') ||
  auth?.permissions?.includes?.('reports.read')
);

const canForceClose = (auth) => Boolean(
  auth?.isRootAdmin ||
  auth?.role === 'Admin' ||
  auth?.role === 'Manager' ||
  auth?.role === 'Supervisor' ||
  auth?.permissions?.includes?.('*') ||
  auth?.permissions?.includes?.('drawer.manage') ||
  auth?.permissions?.includes?.('drawer.force_close') ||
  auth?.permissions?.includes?.('employees.permissions.manage')
);

export function createDrawerController(d) {
  return {
    screen: async (r, s) => sendSuccess(s, await getDrawerScreen(c(r, d))),
    list: async (r, s) => sendSuccess(s, await listShifts(r.validated.query, c(r, d))),
    details: async (r, s) => sendSuccess(s, await getShift(r.validated.params.id, c(r, d))),
    open: async (r, s) =>
      sendCreated(s, {
        shift: shiftDto(await openShift({ ...r.validated.body, scopeId: r.auth.actorId }, c(r, d)))
      }),
    cashIn: async (r, s) => {
      const x = await createManualMovement(
        r.validated.params.id,
        { ...r.validated.body, direction: 'IN' },
        c(r, d)
      );
      sendCreated(s, { transaction: transactionDto(x.transaction), shift: shiftDto(x.shift) });
    },
    cashOut: async (r, s) => {
      const x = await createManualMovement(
        r.validated.params.id,
        { ...r.validated.body, direction: 'OUT' },
        c(r, d)
      );
      sendCreated(s, { transaction: transactionDto(x.transaction), shift: shiftDto(x.shift) });
    },
    close: async (r, s) => {
      const isBlind = !canViewExpected(r.auth);
      const shift = await closeShift(r.validated.params.id, r.validated.body, {
        ...c(r, d),
        canForceClose: canForceClose(r.auth)
      });
      sendSuccess(s, {
        shift: shiftDto(shift, { isBlind })
      });
    },
    kpis: async (r, s) =>
      sendSuccess(s, await getShiftFinancialKpis(r.validated.params.id, c(r, d))),
    print: async (r, s) => sendSuccess(s, await getPrintData(r.validated.params.id, c(r, d))),
    movementPrint: async (r, s) => {
      const txId = r.params?.txId || r.params?.id || r.validated?.params?.txId || r.validated?.params?.id;
      sendSuccess(s, await getMovementPrintData(txId, c(r, d)));
    },
    kickDrawer: async (r, s) => {
      const pin = r.body?.pin === 5 ? 5 : 2;
      const kickBuffer = buildDrawerKickBuffer(pin);
      sendSuccess(s, {
        success: true,
        command: 'ESC/POS DRAWER KICK',
        pin,
        rawHex: kickBuffer.toString('hex'),
        rawBase64: kickBuffer.toString('base64'),
        timestamp: new Date().toISOString()
      });
    },
    transactions: async (r, s) =>
      sendSuccess(
        s,
        await listShiftTransactions(r.validated.params.id, r.validated.query, c(r, d))
      ),
    alerts: async (r, s) =>
      sendSuccess(s, await listShiftAlerts(r.validated.params.id, r.validated.query, c(r, d))),
    health: async (r, s) =>
      sendSuccess(s, await d.publicService.getDrawerHealthProbe(c(r, d)))
  };
}
