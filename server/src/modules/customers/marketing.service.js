import { runInTransaction } from '../../platform/database/transaction.js';
import { ApiError } from '../../platform/http/api-error.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { Customer, CustomerMarketingMessage, CustomerMarketingTemplate } from './customer.models.js';

import { toApiString } from '../../platform/database/decimal.js';

const defaults = { Customer, CustomerMarketingMessage, CustomerMarketingTemplate };

export function renderMarketingTemplate(text = '', customer = {}) {
  const vars = {
    name: customer.name ?? '',
    phone: customer.phone ?? customer.phoneNormalized ?? '',
    orderCount: String(customer.orderCount ?? 0),
    lifetimeValue: toApiString(customer.lifetimeValue ?? '0')
  };
  return String(text).replace(/\{\{?\s*(name|phone|orderCount|lifetimeValue)\s*\}?\}/g, (_, key) => vars[key] ?? '');
}

export async function listMarketingTemplates(context = {}) {
  const models = context.customerModels ?? defaults;
  return models.CustomerMarketingTemplate.find({ active: true }).sort({ updatedAt: -1, _id: -1 }).lean();
}

export async function createMarketingTemplate(input, context = {}) {
  return runInTransaction(async (tx) => {
    const models = context.customerModels ?? defaults;
    const [template] = await models.CustomerMarketingTemplate.create([
      { ...input, createdBy: context.actorId, updatedBy: context.actorId }
    ], { session: tx.session });
    await writeAudit({ eventType: 'CUSTOMER_MARKETING_TEMPLATE_CREATED', category: 'CUSTOMERS', module: 'customers', action: 'MARKETING_TEMPLATE_CREATED', actor: { type: context.actorType, id: context.actorId }, entity: { type: 'CustomerMarketingTemplate', id: template._id }, result: 'SUCCESS', severity: 'INFO', requestId: context.requestId }, { ...context, ...tx });
    const seq = await nextSequence(`marketing-template:${template._id}`, { ...context, ...tx });
    await enqueueDomainEvent({ aggregateType: 'CustomerMarketingTemplate', aggregateId: String(template._id), eventType: 'marketing.template.created', payload: { templateId: String(template._id), name: template.name }, sequence: seq }, { ...context, ...tx });
    return template;
  }, context, context.transactionOptions);
}

export async function updateMarketingTemplate(templateId, input, context = {}) {
  return runInTransaction(async (tx) => {
    const models = context.customerModels ?? defaults;
    const template = await models.CustomerMarketingTemplate.findById(templateId).session(tx.session);
    if (!template) {
      throw new ApiError({ code: 'MARKETING_TEMPLATE_NOT_FOUND', status: 404, messageAr: 'قالب الرسالة غير موجود' });
    }
    if (input.name !== undefined) template.name = input.name;
    if (input.greeting !== undefined) template.greeting = input.greeting;
    if (input.body !== undefined) template.body = input.body;
    if (input.active !== undefined) template.active = input.active;
    template.updatedBy = context.actorId;
    await template.save({ session: tx.session });
    await writeAudit({ eventType: 'CUSTOMER_MARKETING_TEMPLATE_UPDATED', category: 'CUSTOMERS', module: 'customers', action: 'MARKETING_TEMPLATE_UPDATED', actor: { type: context.actorType, id: context.actorId }, entity: { type: 'CustomerMarketingTemplate', id: template._id }, result: 'SUCCESS', severity: 'INFO', requestId: context.requestId }, { ...context, ...tx });
    const seq = await nextSequence(`marketing-template:${template._id}`, { ...context, ...tx });
    await enqueueDomainEvent({ aggregateType: 'CustomerMarketingTemplate', aggregateId: String(template._id), eventType: 'marketing.template.updated', payload: { templateId: String(template._id), active: template.active }, sequence: seq }, { ...context, ...tx });
    return template;
  }, context, context.transactionOptions);
}

export async function recordMarketingMessage(customerId, input, context = {}) {
  return runInTransaction(async (tx) => {
    const models = context.customerModels ?? defaults;
    const [customer, template] = await Promise.all([
      models.Customer.findById(customerId).session(tx.session),
      models.CustomerMarketingTemplate.findById(input.templateId).session(tx.session)
    ]);
    if (!customer) throw new ApiError({ code: 'CUSTOMER_NOT_FOUND', status: 404, messageAr: 'العميل غير موجود' });
    if (!template || !template.active) throw new ApiError({ code: 'MARKETING_TEMPLATE_NOT_FOUND', status: 404, messageAr: 'قالب الرسالة غير متاح' });
    if (!customer.phoneNormalized) throw new ApiError({ code: 'CUSTOMER_PHONE_REQUIRED', status: 422, messageAr: 'لا يوجد رقم واتساب صالح للعميل' });
    const renderedMessage = renderMarketingTemplate(input.message, customer);
    const [message] = await models.CustomerMarketingMessage.create([{
      customerId: customer._id, templateId: template._id, templateName: template.name,
      phone: customer.phoneNormalized, message: renderedMessage, sentBy: context.actorId
    }], { session: tx.session });
    await writeAudit({ eventType: 'CUSTOMER_MARKETING_MESSAGE_SENT', category: 'CUSTOMERS', module: 'customers', action: 'MARKETING_MESSAGE_SENT', actor: { type: context.actorType, id: context.actorId }, entity: { type: 'Customer', id: customer._id }, result: 'SUCCESS', severity: 'INFO', metadataSafe: { templateName: template.name }, requestId: context.requestId }, { ...context, ...tx });
    const seq = await nextSequence(`customer-profile:${customer._id}`, { ...context, ...tx });
    await enqueueDomainEvent({ aggregateType: 'CustomerProfile', aggregateId: String(customer._id), eventType: 'customer.marketing-message.sent', payload: { customerId: String(customer._id), templateId: String(template._id), messageId: String(message._id) }, sequence: seq }, { ...context, ...tx });
    return message;
  }, context, context.transactionOptions);
}
