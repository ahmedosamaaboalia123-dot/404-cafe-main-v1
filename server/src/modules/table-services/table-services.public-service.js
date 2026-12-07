import {
  adminCancelServiceRequest as adminCancelServiceRequestService,
  cancelServiceRequest as cancelServiceRequestService,
  closeSessionServices as closeSessionServicesService,
  createOrderReviewRequest as createOrderReviewRequestService,
  createServiceRequest as createServiceRequestService,
  getTableServicesStats as getTableServicesStatsService,
  rebuildServiceProjections as rebuildServiceProjectionsService,
  resolveProposalServices as resolveProposalServicesService,
  resolveServiceRequest as resolveServiceRequestService
} from './table-services.service.js';
import { serviceRequestDto } from './table-services.mapper.js';

export { getServiceRequestDetails, getServicesScreen } from './table-services.queries.js';

// TSV-C12 & TSV-S04: Ports Isolation & Contract Completeness
export async function createServiceRequest(...args) {
  const result = await createServiceRequestService(...args);
  return {
    ...result,
    serviceRequest: result.serviceRequest ? serviceRequestDto(result.serviceRequest) : null
  };
}

export async function createOrderReviewRequest(...args) {
  const result = await createOrderReviewRequestService(...args);
  return {
    ...result,
    serviceRequest: result.serviceRequest ? serviceRequestDto(result.serviceRequest) : null
  };
}

export async function resolveServiceRequest(...args) {
  const doc = await resolveServiceRequestService(...args);
  return doc ? serviceRequestDto(doc) : null;
}

export async function cancelServiceRequest(...args) {
  const doc = await cancelServiceRequestService(...args);
  return doc ? serviceRequestDto(doc) : null;
}

export async function adminCancelServiceRequest(...args) {
  const doc = await adminCancelServiceRequestService(...args);
  return doc ? serviceRequestDto(doc) : null;
}

export const closeSessionServices = closeSessionServicesService;
export const resolveProposalServices = resolveProposalServicesService;
export const getTableServicesStats = getTableServicesStatsService;
export const rebuildServiceProjections = rebuildServiceProjectionsService;
