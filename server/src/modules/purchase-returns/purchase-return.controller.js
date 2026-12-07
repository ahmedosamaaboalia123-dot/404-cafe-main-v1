import { sendCreated, sendSuccess } from '../../platform/http/response.js';
import { returnDto, returnItemDto, returnMovementDto } from './purchase-return.dtos.js';
import {
  getPurchaseReturnDetails,
  getPurchaseReturnPrintData,
  getPurchaseReturnsScreen
} from './purchase-return.queries.js';
import { createPurchaseReturn, voidPurchaseReturn } from './purchase-return.service.js';
const ctx = (req, d) => ({
  ...req.auth,
  ...d.serviceContext,
  operationRequestId: req.operationRequestId
});
export function createPurchaseReturnController(d) {
  return {
    screen: async (req, res) =>
      sendSuccess(res, await getPurchaseReturnsScreen(req.validated.query, ctx(req, d))),
    create: async (req, res) => {
      const x = await createPurchaseReturn(req.validated.body, ctx(req, d));
      sendCreated(res, {
        return: returnDto(x.return),
        items: x.items.map(returnItemDto),
        movements: x.movements.map(returnMovementDto),
        affectedMaterials: x.affectedMaterials
      });
    },
    voidReturn: async (req, res) => {
      const x = await voidPurchaseReturn(
        req.validated.params.id,
        req.validated.body ?? {},
        ctx(req, d)
      );
      sendSuccess(res, { return: returnDto(x.return) });
    },
    details: async (req, res) =>
      sendSuccess(res, await getPurchaseReturnDetails(req.validated.params.id, ctx(req, d))),
    print: async (req, res) =>
      sendSuccess(res, await getPurchaseReturnPrintData(req.validated.params.id, ctx(req, d)))
  };
}
