import { add, compare, subtract, toApiString, toDecimal128 } from '../../platform/database/decimal.js';
import { runInTransaction } from '../../platform/database/transaction.js';
import { writeAudit } from '../../platform/audit/audit-writer.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { ApiError } from '../../platform/http/api-error.js';
import { normalizePhone } from '../../shared/utils/normalize-phone.js';
import { normalizeName } from '../../shared/utils/normalize-name.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { Customer } from './customer.models.js';

const defaults = { Customer };

async function record(kind, customerId, payload, context) {
  const sequence = await nextSequence(`customer-profile:${customerId}`, context);
  await writeAudit(
    {
      eventType: kind.toUpperCase().replaceAll('.', '_').replaceAll('-', '_'),
      category: 'BUSINESS',
      module: 'customers',
      action: kind,
      actor: { type: context.actorType, id: context.actorId },
      entity: { type: 'Customer', id: customerId },
      result: 'SUCCESS',
      severity: 'INFO',
      metadataSafe: payload,
      requestId: context.requestId
    },
    context
  );
  await enqueueDomainEvent(
    {
      aggregateType: 'CustomerProfile',
      aggregateId: String(customerId),
      eventType: kind,
      payload,
      sequence
    },
    context
  );
}

export async function upsertCustomerForOrder(input, orderMeta = {}, context = {}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await runInTransaction(
    async (tx) => {
      const models = context.customerModels ?? defaults;
      const phoneNormalized = normalizePhone(input.phone);
      const orderTotal = orderMeta.orderTotal ?? '0';
      const orderCreatedAt = orderMeta.orderCreatedAt ?? context.now ?? new Date();
      let customer = await models.Customer.findOne({ phoneNormalized }).session(tx.session);
      if (!customer) {
        try {
          const [created] = await models.Customer.create(
            [
              {
                name: input.name,
                normalizedName: normalizeName(input.name),
                phone: input.phone,
                phoneNormalized,
                address: input.address,
                orderCount: 1,
                completedOrderCount: 0,
                lifetimeValue: toDecimal128(orderTotal),
                lastOrderAt: orderCreatedAt,
                lastProfileOrderAt: orderCreatedAt,
                operationRequestId: context.operationRequestId
              }
            ],
            { session: tx.session }
          );
          customer = created;
          await record(
            'customer.upserted',
            customer._id,
            { customerId: String(customer._id), phoneNormalized },
            { ...context, ...tx }
          );
          return customer;
        } catch (error) {
          if (error?.code !== 11000) throw error;
          customer = await models.Customer.findOne({ phoneNormalized }).session(tx.session);
          if (!customer) throw error;
        }
      }
      const isNewer = !customer.lastProfileOrderAt || orderCreatedAt >= customer.lastProfileOrderAt;
      if (isNewer) {
        if (!customer.name && input.name) {
          customer.name = input.name;
          customer.normalizedName = normalizeName(input.name);
        }
        if (input.email !== undefined) customer.email = input.email;
      if (input.address !== undefined) customer.address = input.address;
        customer.lastProfileOrderAt = orderCreatedAt;
      }
      customer.orderCount += 1;
      customer.lifetimeValue = toDecimal128(
        add(toApiString(customer.lifetimeValue ?? '0'), orderTotal)
      );
      if (!customer.lastOrderAt || orderCreatedAt >= customer.lastOrderAt)
        customer.lastOrderAt = orderCreatedAt;
      await customer.save({ session: tx.session });
      await record(
        'customer.upserted',
        customer._id,
        { customerId: String(customer._id), phoneNormalized },
        { ...context, ...tx }
      );
      return customer;
    },
    context,
    context.transactionOptions
  );
    } catch (error) {
      if (error?.name === 'VersionError' && attempt < 2) continue;
      throw error;
    }
  }
}

export async function recordCustomerOrderCompletion(customerId, context = {}) {
  if (!customerId) return null;
  return runInTransaction(
    async (tx) => {
      const models = context.customerModels ?? defaults;
      const customer = await models.Customer.findById(customerId).session(tx.session);
      if (!customer) return null;
      customer.completedOrderCount += 1;
      await customer.save({ session: tx.session });
      return customer;
    },
    context,
    context.transactionOptions
  );
}

export async function createCustomer(input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.customerModels ?? defaults;
      const phoneNormalized = normalizePhone(input.phone);
      const existing = await models.Customer.findOne({ phoneNormalized }).session(tx.session);
      if (existing)
        throw new ApiError({
          code: 'CUSTOMER_PHONE_EXISTS',
          status: 409,
          messageAr: 'يوجد عميل بهذا الهاتف بالفعل'
        });
      let customer;
      try {
        const [created] = await models.Customer.create(
          [
            {
              name: input.name,
              normalizedName: normalizeName(input.name),
              phone: input.phone,
              phoneNormalized,
              email: input.email,
              address: input.address,
              socialLinks: input.socialLinks ?? [],
              orderCount: 0,
              completedOrderCount: 0,
              lifetimeValue: toDecimal128('0'),
              operationRequestId: context.operationRequestId
            }
          ],
          { session: tx.session }
        );
        customer = created;
      } catch (error) {
        if (error?.code === 11000) {
          throw new ApiError({
            code: 'CUSTOMER_PHONE_EXISTS',
            status: 409,
            messageAr: 'يوجد عميل بهذا الهاتف بالفعل'
          });
        }
        throw error;
      }
      await record(
        'customer.created',
        customer._id,
        {
          customerId: String(customer._id),
          name: customer.name,
          phoneNormalized,
          status: customer.status ?? 'ACTIVE'
        },
        { ...context, ...tx }
      );
      return customer;
    },
    context,
    context.transactionOptions
  );
}

export async function updateCustomerProfile(id, input, context = {}) {
  return runInTransaction(
    async (tx) => {
      const models = context.customerModels ?? defaults;
      const customer = await models.Customer.findOne({
        _id: id,
        version: input.expectedVersion
      }).session(tx.session);
      if (!customer)
        throw new ApiError({
          code: 'CUSTOMER_VERSION_CONFLICT',
          status: 409,
          messageAr: 'العميل غير موجود أو تغير'
        });
      if (input.phone !== undefined) {
        const phoneNormalized = normalizePhone(input.phone);
        if (!phoneNormalized) {
          throw new ApiError({
            code: 'INVALID_PHONE',
            status: 400,
            messageAr: 'رقم الهاتف غير صالح'
          });
        }
        if (phoneNormalized !== customer.phoneNormalized) {
          const existingTarget = await models.Customer.findOne({
            phoneNormalized,
            _id: { $ne: customer._id }
          }).session(tx.session);
          if (existingTarget) {
            existingTarget.orderCount += customer.orderCount ?? 0;
            existingTarget.completedOrderCount += customer.completedOrderCount ?? 0;
            existingTarget.lifetimeValue = toDecimal128(
              add(
                toApiString(existingTarget.lifetimeValue ?? '0'),
                toApiString(customer.lifetimeValue ?? '0')
              )
            );
            if (
              customer.lastOrderAt &&
              (!existingTarget.lastOrderAt || customer.lastOrderAt > existingTarget.lastOrderAt)
            ) {
              existingTarget.lastOrderAt = customer.lastOrderAt;
            }
            if (!existingTarget.address && (input.address ?? customer.address)) {
              existingTarget.address = input.address ?? customer.address;
            }
            const mergedLinks = new Set([
              ...(existingTarget.socialLinks ?? []),
              ...(input.socialLinks ?? customer.socialLinks ?? [])
            ]);
            existingTarget.socialLinks = Array.from(mergedLinks);
            await existingTarget.save({ session: tx.session });
            await models.Customer.deleteOne({ _id: customer._id }).session(tx.session);
            await record(
              'customer.merged',
              existingTarget._id,
              {
                targetCustomerId: String(existingTarget._id),
                mergedFromCustomerId: String(customer._id),
                phoneNormalized
              },
              { ...context, ...tx }
            );
            return existingTarget;
          }
          customer.phone = input.phone;
          customer.phoneNormalized = phoneNormalized;
        }
      }
      if (input.name !== undefined) {
        customer.name = input.name;
        customer.normalizedName = normalizeName(input.name);
      }
      if (input.email !== undefined) customer.email = input.email;
      if (input.address !== undefined) customer.address = input.address;
      if (input.socialLinks !== undefined) customer.socialLinks = input.socialLinks;
      if (input.status !== undefined) {
        const prevStatus = customer.status;
        customer.status = input.status;
        customer.blockReason = input.status === 'BLOCKED' ? input.reason : undefined;
        if (input.status === 'BLOCKED' && prevStatus !== 'BLOCKED') {
          await writeAudit(
            {
              eventType: 'CUSTOMER_BLOCKED',
              category: 'SECURITY',
              module: 'customers',
              action: 'customer.blocked',
              actor: { type: context.actorType, id: context.actorId },
              entity: { type: 'Customer', id: customer._id },
              result: 'SUCCESS',
              severity: 'WARN',
              metadataSafe: { reason: input.reason ?? null },
              requestId: context.requestId
            },
            { ...context, ...tx }
          );
          await enqueueDomainEvent(
            {
              aggregateType: 'CustomerProfile',
              aggregateId: String(customer._id),
              eventType: 'customer.blocked',
              payload: {
                customerId: String(customer._id),
                name: customer.name,
                reason: input.reason ?? null
              },
              sequence: await nextSequence(`customer-profile:${customer._id}`, { ...context, ...tx })
            },
            { ...context, ...tx }
          );
        } else if (prevStatus === 'BLOCKED' && input.status !== 'BLOCKED') {
          await writeAudit(
            {
              eventType: 'CUSTOMER_UNBLOCKED',
              category: 'SECURITY',
              module: 'customers',
              action: 'customer.unblocked',
              actor: { type: context.actorType, id: context.actorId },
              entity: { type: 'Customer', id: customer._id },
              result: 'SUCCESS',
              severity: 'WARN',
              requestId: context.requestId
            },
            { ...context, ...tx }
          );
        }
      }
      await customer.save({ session: tx.session });
      await record(
        'customer.updated',
        customer._id,
        {
          customerId: String(customer._id),
          name: customer.name,
          phoneNormalized: customer.phoneNormalized,
          status: customer.status ?? 'ACTIVE'
        },
        { ...context, ...tx }
      );
      return customer;
    },
    context,
    context.transactionOptions
  );
}

export async function revertOrderMetrics(customerId, orderTotal = '0', context = {}) {
  if (!customerId) return null;
  return runInTransaction(
    async (tx) => {
      const models = context.customerModels ?? defaults;
      const customer = await models.Customer.findById(customerId).session(tx.session);
      if (!customer) return null;
      customer.orderCount = Math.max(0, (customer.orderCount ?? 0) - 1);
      const currentLtv = toApiString(customer.lifetimeValue ?? '0');
      const delta = toApiString(orderTotal ?? '0');
      const diff = subtract(currentLtv, delta);
      const nextLtv = compare(diff, '0') < 0 ? '0' : toApiString(diff);
      customer.lifetimeValue = toDecimal128(nextLtv);
      await customer.save({ session: tx.session });
      return customer;
    },
    context,
    context.transactionOptions
  );
}

export async function validateCustomerNotBlocked(phoneOrId, context = {}) {
  if (!phoneOrId) return null;
  const models = context.customerModels ?? defaults;
  const str = String(phoneOrId).trim();
  const isObjectId = /^[a-f\d]{24}$/i.test(str);
  const query = isObjectId ? { _id: str } : { phoneNormalized: normalizePhone(str) };
  if (!isObjectId && !query.phoneNormalized) return null;
  const customer = await models.Customer.findOne(query).select('_id status blockReason').lean();
  if (customer?.status === 'BLOCKED') {
    throw new ApiError({
      code: 'CUSTOMER_BLOCKED',
      status: 403,
      messageAr: customer.blockReason ? `العميل محظور: ${customer.blockReason}` : 'العميل محظور من الطلب'
    });
  }
  return customer;
}

export async function posLookup(phone, context = {}) {
  const phoneNormalized = normalizePhone(phone);
  if (!phoneNormalized) return null;
  const models = context.customerModels ?? defaults;
  const customer = await models.Customer.findOne({ phoneNormalized })
    .select('_id name phone phoneNormalized address notes status blockReason orderCount lifetimeValue')
    .lean();
  if (!customer) return null;
  return {
    id: String(customer._id),
    name: customer.name,
    phone: customer.phone,
    phoneNormalized: customer.phoneNormalized,
    address: customer.address ?? null,
    notes: customer.notes ?? null,
    status: customer.status ?? 'ACTIVE',
    blockReason: customer.blockReason ?? null,
    orderCount: customer.orderCount ?? 0,
    lifetimeValue: toApiString(customer.lifetimeValue ?? '0')
  };
}

export async function mergeCustomerProfiles(sourceId, targetId, context = {}) {
  if (!sourceId || !targetId || String(sourceId) === String(targetId)) {
    throw new ApiError({
      code: 'INVALID_MERGE_TARGETS',
      status: 400,
      messageAr: 'معرفات العملاء غير صالحة للدمج'
    });
  }
  return runInTransaction(
    async (tx) => {
      const models = context.customerModels ?? defaults;
      const [source, target] = await Promise.all([
        models.Customer.findById(sourceId).session(tx.session),
        models.Customer.findById(targetId).session(tx.session)
      ]);
      if (!source || !target) {
        throw new ApiError({
          code: 'CUSTOMER_NOT_FOUND',
          status: 404,
          messageAr: 'أحد ملفات العملاء غير موجود'
        });
      }
      target.orderCount += source.orderCount ?? 0;
      target.completedOrderCount += source.completedOrderCount ?? 0;
      target.lifetimeValue = toDecimal128(
        add(toApiString(target.lifetimeValue ?? '0'), toApiString(source.lifetimeValue ?? '0'))
      );
      if (source.lastOrderAt && (!target.lastOrderAt || source.lastOrderAt > target.lastOrderAt)) {
        target.lastOrderAt = source.lastOrderAt;
      }
      if (!target.address && source.address) target.address = source.address;
      target.socialLinks = Array.from(
        new Set([...(target.socialLinks ?? []), ...(source.socialLinks ?? [])])
      );
      await target.save({ session: tx.session });
      await models.Customer.deleteOne({ _id: source._id }).session(tx.session);
      await record(
        'customer.merged',
        target._id,
        {
          targetCustomerId: String(target._id),
          mergedFromCustomerId: String(source._id),
          phoneNormalized: target.phoneNormalized
        },
        { ...context, ...tx }
      );
      return target;
    },
    context,
    context.transactionOptions
  );
}
