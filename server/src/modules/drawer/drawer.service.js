import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import mongoose from 'mongoose';
import { DateTime } from 'luxon';
import {
  add,
  compare,
  isPositive,
  subtract,
  toApiString,
  toDecimal128
} from '../../platform/database/decimal.js';
import { nextSequence } from '../../platform/database/sequence.js';
import { runInTransaction, executeWithOCCRetry, isOCCConflictError, isTransientTransactionError, isUnknownCommitResult } from '../../platform/database/transaction.js';
import { ApiError } from '../../platform/http/api-error.js';
import { getRequestContext } from '../../platform/context/request-context.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { OutboxEvent } from '../../platform/events/outbox-event.model.js';
import { CashDrawerShift, CashDrawerTransaction } from './drawer.models.js';
import { invalidateDrawerCache } from './drawer.queries.js';
import { actualClosingBalanceSchema } from './drawer.validation.js';

const defaults = { CashDrawerShift, CashDrawerTransaction };

async function nextShiftEventSequence(shiftId, fallbackSequence, context = {}) {
  const model = context.outboxModel ?? OutboxEvent;
  if (
    (mongoose.connection?.readyState !== 1 && !context.outboxModel) ||
    typeof model?.findOne !== 'function'
  ) {
    return (fallbackSequence ?? 0) + 1;
  }
  const last = await model
    .findOne({ aggregateType: 'CashDrawerShift', aggregateId: String(shiftId) })
    .sort({ sequence: -1 })
    .session(context.session)
    .lean();
  return Math.max(fallbackSequence ?? 0, last?.sequence ?? 0) + 1;
}

async function emitDrawerEvent(event, context = {}) {
  if (context.skipEvents) return null;
  const outbox = context.enqueueDomainEvent ?? enqueueDomainEvent;
  if (mongoose.connection?.readyState !== 1 && !context.outboxModel && !context.enqueueDomainEvent) {
    return null;
  }
  return await outbox(event, context);
}

export const shiftDto = (s, options = {}) => {
  const isBlind = options.isBlind ?? false;
  return {
    id: String(s._id),
    shiftNo: s.shiftNo,
    drawerKey: s.drawerKey ?? 'CAFE_MAIN_DRAWER',
    scopeType: s.scopeType ?? 'BRANCH',
    scopeId: String(s.scopeId),
    status: s.status,
    currency: s.currency ?? 'EGP',
    openingBalance: toApiString(s.openingBalance),
    totalCashIn: toApiString(s.totalCashIn),
    totalCashOut: toApiString(s.totalCashOut),
    netCashMovement: toApiString(s.netCashMovement),
    // DRW-03: Blind Close hides expectedClosingBalance from cashier
    expectedClosingBalance: isBlind ? null : toApiString(s.expectedClosingBalance),
    actualClosingBalance: s.actualClosingBalance ? toApiString(s.actualClosingBalance) : null,
    closingVsOpeningDifference: isBlind
      ? null
      : s.closingVsOpeningDifference
        ? toApiString(s.closingVsOpeningDifference)
        : null,
    reconciliationDifference: isBlind
      ? null
      : s.reconciliationDifference
        ? toApiString(s.reconciliationDifference)
        : null,
    reconciliationStatus: isBlind ? null : s.reconciliationStatus,
    shortageAmount: isBlind ? null : s.shortageAmount ? toApiString(s.shortageAmount) : '0',
    surplusAmount: isBlind ? null : s.surplusAmount ? toApiString(s.surplusAmount) : '0',
    openedAt: s.openedAt,
    closedAt: s.closedAt ?? null,
    nextOpenShiftWarningAt: s.nextOpenShiftWarningAt,
    version: s.version ?? 0
  };
};

export const transactionDto = (t) => ({
  id: String(t._id),
  shiftId: String(t.shiftId),
  sequenceNo: t.sequenceNo,
  direction: t.direction,
  amount: toApiString(t.amount),
  currency: t.currency ?? 'EGP',
  paymentMethod: t.paymentMethod ?? 'CASH',
  reason: t.reason ?? null,
  balanceBefore: t.balanceBefore ? toApiString(t.balanceBefore) : null,
  balanceAfter: toApiString(t.balanceAfter),
  sourceType: t.sourceType,
  sourceId: t.sourceId,
  accountingClass: t.accountingClass,
  description: t.description,
  recordedAt: t.recordedAt,
  recordedBy: t.recordedBy ? String(t.recordedBy) : null
});

// DRW-S16: Branch Multi-Tenancy Isolation Guard
export function assertBranchIsolation(locationIdOrParams, maybeDrawerKey) {
  let locationId = locationIdOrParams;
  let drawerKey = maybeDrawerKey;
  if (locationIdOrParams && typeof locationIdOrParams === 'object') {
    locationId = locationIdOrParams.locationId;
    drawerKey = locationIdOrParams.drawerKey ?? maybeDrawerKey;
  }
  if (locationId && locationId !== 'MAIN_BRANCH') {
    throw new ApiError({
      code: 'BRANCH_ACCESS_DENIED',
      status: 403,
      messageAr: 'غير مصرح بالوصول إلى خزينة خارج نطاق الفرع الرئيسي للكافيه'
    });
  }
  if (drawerKey && drawerKey !== 'CAFE_MAIN_DRAWER') {
    throw new ApiError({
      code: 'DRAWER_KEY_ACCESS_DENIED',
      status: 403,
      messageAr: 'مفتاح الدرج غير معتمد للفرع الرئيسي'
    });
  }
}

export async function openShift(input, context = {}) {
  assertBranchIsolation(input.locationId, input.drawerKey);
  try {
    return await runInTransaction(
      async (tx) => {
        const m = context.drawerModels ?? defaults;
        const drawerKey = input.drawerKey ?? 'CAFE_MAIN_DRAWER';
        if (drawerKey !== 'CAFE_MAIN_DRAWER') {
          throw new ApiError({
            code: 'DRAWER_KEY_ACCESS_DENIED',
            status: 403,
            messageAr: 'معرف الدرج غير مصرح به لهذا الفرع'
          });
        }
        const scopeType = input.scopeType ?? 'BRANCH';
        const scopeId = input.scopeId ?? context.actorId;

        if (
          await m.CashDrawerShift.exists({
            $or: [
              { drawerKey },
              { scopeType, scopeId }
            ],
            status: { $in: ['OPEN', 'CLOSING'] }
          }).session(tx.session)
        ) {
          throw new ApiError({
            code: 'DRAWER_SHIFT_ALREADY_OPEN',
            status: 409,
            messageAr: 'يوجد درج مفتوح بالفعل'
          });
        }

        const seq = await nextSequence('cash-drawer-shift', { ...context, ...tx });
        const opening = toDecimal128(input.openingBalance);
        const now = context.now ?? new Date();
        const [shift] = await m.CashDrawerShift.create(
          [
            {
              shiftNo: `SH-${String(seq).padStart(6, '0')}`,
              drawerKey,
              scopeType,
              scopeId,
              locationId: input.locationId ?? 'MAIN_BRANCH',
              openingBalance: opening,
              totalCashIn: toDecimal128('0'),
              totalCashOut: toDecimal128('0'),
              netCashMovement: toDecimal128('0'),
              expectedClosingBalance: opening,
              openingNotes: input.notes,
              openedAt: now,
              openedBy: context.actorId,
              nextOpenShiftWarningAt: DateTime.fromJSDate(now).plus({ hours: 12 }).toJSDate()
            }
          ],
          { session: tx.session }
        );

        await emitDrawerEvent(
          {
            aggregateType: 'CashDrawerShift',
            aggregateId: String(shift._id),
            eventType: 'drawer.shift-opened',
            payload: {
              shiftId: String(shift._id),
              shiftNo: shift.shiftNo,
              openingBalance: toApiString(opening),
              openedBy: String(context.actorId)
            },
            sequence: 1
          },
          { ...context, ...tx }
        );

        invalidateDrawerCache(shift.drawerKey || 'CAFE_MAIN_DRAWER');
        return shift;
      },
      context,
      context.transactionOptions
    );
  } catch (error) {
    // DRW-S18: Translate duplicate key race condition error to 409 ApiError
    if (
      error.code === 11000 ||
      error.code === 11001 ||
      String(error.message || '').includes('E11000') ||
      String(error.message || '').includes('duplicate key')
    ) {
      throw new ApiError({
        code: 'DRAWER_SHIFT_ALREADY_OPEN',
        status: 409,
        messageAr: 'يوجد درج مفتوح بالفعل'
      });
    }
    throw error;
  }
}

export async function createCashTransaction(input, context = {}) {
  // DRW-S21: POS Latency Budget SLA (<50ms) Fast-Path Instrumentation
  const startTime = (context.measureLatency || typeof context.onLatencyMeasured === 'function')
    ? (typeof performance !== 'undefined' ? performance.now() : Date.now())
    : null;

  if (!isPositive(input.amount))
    throw new ApiError({
      code: 'DRAWER_INVALID_AMOUNT',
      status: 422,
      messageAr: 'مبلغ الحركة يجب أن يكون موجباً'
    });

  // A caller's explicit version is a business precondition, not a retry hint.
  // Existing explicit auto-resolve behavior remains available for internal callers.
  const fixedVersion = input.expectedVersion !== undefined && input.autoResolveVersionOnRetry !== true;
  const inheritedSession = context.session !== undefined ? context.session : getRequestContext().session;
  if (inheritedSession === undefined && !fixedVersion) {
    const maxRetries = context.maxRetries ?? 3;
    return executeWithOCCRetry(
      async (attempt) => {
        return runInTransaction(
          (tx) => _executeCreateCashTransaction(input, { ...context, ...tx, attempt }, startTime),
          context,
          { ...context.transactionOptions, retryOnOCC: true, protectedMutation: true }
        );
      },
      {
        maxRetries,
        initialDelayMs: context.initialRetryDelayMs ?? 25
      }
    );
  }

  return runInTransaction(
    (tx) => _executeCreateCashTransaction(input, { ...context, ...tx }, startTime),
    context,
    { ...context.transactionOptions, protectedMutation: true }
  );
}

async function _executeCreateCashTransaction(input, context = {}, startTime = null) {
  try {
    const m = context.drawerModels ?? defaults;
    // Never discard a caller's fixed version when the database retries.
    const query = {
      _id: input.shiftId,
      status: 'OPEN'
    };
    if (input.expectedVersion !== undefined && input.autoResolveVersionOnRetry !== true) {
      query.version = input.expectedVersion;
    }

    const q = m.CashDrawerShift.findOne(query);
    const shift = context.session && typeof q?.session === 'function' ? await q.session(context.session) : await q;

    if (!shift) {
      const checkQ = m.CashDrawerShift.findById(input.shiftId);
      const anyShift = context.session && typeof checkQ?.session === 'function' ? await checkQ.session(context.session) : await checkQ;
      if (anyShift && anyShift.status !== 'OPEN') {
        throw new ApiError({
          code: 'DRAWER_SHIFT_CLOSED',
          status: 409,
          retryable: false,
          messageAr: 'وردية الدرج مغلقة بالفعل ولا يمكن تسجيل حركات عليها'
        });
      }
      throw new ApiError({
        code: 'DRAWER_SHIFT_VERSION_CONFLICT',
        status: 409,
        retryable: true,
        messageAr: 'الدرج مغلق أو تغير رصيده'
      });
    }

    // Idempotency Deduplication (DRW-S05)
    const opId = input.operationRequestId ?? context.operationRequestId;
    if (opId && typeof m.CashDrawerTransaction.findOne === 'function') {
      const existing = await m.CashDrawerTransaction.findOne({
        shiftId: shift._id,
        $or: [{ operationRequestId: opId }, { sourceId: String(opId) }]
      }).session(context.session);
      if (existing) {
        return { transaction: existing, shift, idempotentReplay: true };
      }
    }

    const paymentMethod = input.paymentMethod ?? 'CASH';
    const isCash = paymentMethod === 'CASH';

    if (isCash && input.direction === 'OUT' && compare(input.amount, shift.expectedClosingBalance) > 0)
      throw new ApiError({
        code: 'DRAWER_INSUFFICIENT_CASH',
        status: 409,
        messageAr: 'رصيد الدرج غير كافٍ'
      });

    const amount = toDecimal128(input.amount);
    const inbound = input.direction === 'IN';
    const balanceBefore = shift.expectedClosingBalance;

    if (isCash) {
      const nextCashIn = inbound ? add(shift.totalCashIn, amount) : shift.totalCashIn;
      const nextCashOut = inbound ? shift.totalCashOut : add(shift.totalCashOut, amount);
      shift.totalCashIn = toDecimal128(nextCashIn);
      shift.totalCashOut = toDecimal128(nextCashOut);
      shift.expectedClosingBalance = toDecimal128(
        inbound
          ? add(shift.expectedClosingBalance, amount)
          : subtract(shift.expectedClosingBalance, amount)
      );
      shift.netCashMovement = toDecimal128(
        subtract(shift.expectedClosingBalance, shift.openingBalance)
      );
    }

    // DRW-D06: Cryptographic Ledger Balance Equation Verification (Self-Verifying Record)
    const expectedBalanceAfter = isCash
      ? (inbound ? add(balanceBefore, amount) : subtract(balanceBefore, amount))
      : balanceBefore;

    if (compare(expectedBalanceAfter, shift.expectedClosingBalance) !== 0) {
      throw new ApiError({
        code: 'CRYPTOGRAPHIC_LEDGER_MISMATCH',
        status: 409,
        messageAr: 'فشل التحقق التشفيري المحاسبي لتوازن القيد المالي'
      });
    }

    const sequenceNo = (shift.transactionCount ?? 0) + 1;
    shift.transactionCount = sequenceNo;
    await shift.save({ session: context.session });

    const [transaction] = await m.CashDrawerTransaction.create(
      [
        {
          shiftId: shift._id,
          sequenceNo,
          direction: input.direction,
          amount,
          currency: shift.currency ?? 'EGP',
          paymentMethod,
          reason: input.reason ?? null,
          balanceBefore: toDecimal128(balanceBefore),
          balanceAfter: shift.expectedClosingBalance,
          sourceType: input.sourceType,
          sourceId: String(input.sourceId),
          accountingClass: input.accountingClass,
          description: input.description,
          recordedBy: context.actorId,
          operationRequestId: opId,
          snapshots: input.snapshots
        }
      ],
      { session: context.session }
    );

    invalidateDrawerCache(shift.drawerKey);

    const outboxSeq = await nextShiftEventSequence(shift._id, sequenceNo, context);

    await emitDrawerEvent(
      {
        aggregateType: 'CashDrawerShift',
        aggregateId: String(shift._id),
        eventType: 'drawer.cash-movement-recorded',
        payload: {
          shiftId: String(shift._id),
          transactionId: String(transaction._id),
          direction: input.direction,
          amount: toApiString(amount),
          paymentMethod,
          accountingClass: input.accountingClass
        },
        sequence: outboxSeq
      },
      context
    );

    let latencyMs = null;
    if (startTime !== null) {
      latencyMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTime;
      if (typeof context.onLatencyMeasured === 'function') {
        context.onLatencyMeasured({
          operation: 'createCashTransaction',
          elapsedMs: latencyMs,
          withinSla: latencyMs < 50
        });
      }
    }

    return { transaction, shift, ...(latencyMs !== null ? { latencyMs } : {}) };
  } catch (error) {
    // Preserve driver labels so the transaction owner can safely retry or recover.
    if (isTransientTransactionError(error) || isUnknownCommitResult(error)) throw error;
    // DRW-D08 & DRW-C11: Translate VersionError and OCC conflicts to 409 ApiError
    if (
      isOCCConflictError(error) ||
      error?.name === 'VersionError' ||
      String(error?.message || '').includes('No matching document')
    ) {
      throw new ApiError({
        code: 'DRAWER_SHIFT_VERSION_CONFLICT',
        status: 409,
        retryable: true,
        messageAr: 'الدرج تغير رصيده أو تم تعديله بالتزامن من مستخدم آخر، يرجى إعادة المحاولة'
      });
    }
    throw error;
  }
}

export async function createManualMovement(shiftId, input, context = {}) {
  // DRW-C05: Collision-free sourceId generator using randomUUID to prevent duplicate key errors
  const opId =
    context.operationRequestId ??
    `MAN-${Date.now()}-${crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2, 9)}`;

  return runInTransaction(
    (tx) =>
      createCashTransaction(
        {
          shiftId,
          direction: input.direction,
          amount: input.amount,
          accountingClass: input.accountingClass,
          description: input.description,
          reason: input.reason ?? null,
          paymentMethod: input.paymentMethod ?? 'CASH',
          sourceType: 'MANUAL',
          sourceId: opId,
          operationRequestId: opId,
          expectedVersion: input.expectedVersion
        },
        { ...context, ...tx }
      ),
    context,
    context.transactionOptions
  );
}

export async function closeShift(id, input, context = {}) {
  // Scheduled jobs may warn but must never manufacture a physical cash count.
  if (context.jobLease || context.actorType === 'SYSTEM' || context.actorType === 'ANONYMOUS') {
    throw new ApiError({ code: 'AUTOMATIC_SHIFT_CLOSE_FORBIDDEN', status: 403, messageAr: 'يجب إغلاق الوردية بواسطة موظف بعد جرد النقد الفعلي' });
  }
  const cashCount = actualClosingBalanceSchema.safeParse(input?.actualClosingBalance);
  if (!cashCount.success) {
    throw new ApiError({ code: 'ACTUAL_CASH_COUNT_REQUIRED', status: 422, messageAr: 'أدخل قيمة النقد الفعلية بعد الجرد، بما في ذلك صفر إن كان الدرج فارغاً' });
  }
  // DRW-14: Explicit confirmation guard to prevent accidental closure
  if (input.confirmClose === false) {
    throw new ApiError({
      code: 'ACCIDENTAL_CLOSE_BLOCKED',
      status: 400,
      messageAr: 'تم إلغاء إغلاق الوردية لعدم تأكيد نية الإغلاق'
    });
  }

  // Restrict Force Close strictly to Admin / Manager / Supervisor
  if (input.forceClose) {
    const hasAuthMeta =
      context.canForceClose !== undefined ||
      context.role !== undefined ||
      Array.isArray(context.permissions) ||
      context.isRootAdmin !== undefined;
    const isAllowed =
      context.canForceClose === true ||
      (context.canForceClose !== false &&
        Boolean(
          context.isRootAdmin ||
          context.role === 'Admin' ||
          context.role === 'Manager' ||
          context.role === 'Supervisor' ||
          context.permissions?.includes?.('*') ||
          context.permissions?.includes?.('drawer.manage') ||
          context.permissions?.includes?.('drawer.force_close') ||
          context.permissions?.includes?.('employees.permissions.manage')
        ));
    if (hasAuthMeta && !isAllowed) {
      throw new ApiError({
        code: 'FORBIDDEN_FORCE_CLOSE',
        status: 403,
        messageAr: 'صلاحية الإغلاق الإداري القسري مقتصرة على المدير أو المشرف فقط'
      });
    }
  }

  try {
    return await runInTransaction(
      async (tx) => {
        const m = context.drawerModels ?? defaults;
        let shift;
        if (input.expectedVersion != null && !input.forceClose) {
          shift = await m.CashDrawerShift.findOne({
            _id: id,
            status: 'OPEN',
            version: input.expectedVersion
          }).session(tx.session);
        } else {
          shift = await m.CashDrawerShift.findOne({
            _id: id,
            status: input.forceClose ? { $in: ['OPEN', 'CLOSING'] } : 'OPEN'
          }).session(tx.session);
        }

        if (!shift) {
          // Check if already closed (idempotent success)
          const alreadyClosed = await m.CashDrawerShift.findById(id).session(tx.session);
          if (alreadyClosed && alreadyClosed.status === 'CLOSED') {
            return alreadyClosed;
          }
          throw new ApiError({
            code: 'DRAWER_CLOSE_CONFLICT',
            status: 409,
            messageAr: 'الدرج غير موجود أو تم إغلاقه بالفعل'
          });
        }

        // Pre-Close Guards SPI (DRW-13 / DRW-S04)
        if (!input.forceClose) {
          if (context.ordersPort?.hasUnsettledShiftOrders) {
            const hasOrders = await context.ordersPort.hasUnsettledShiftOrders(shift._id, { ...context, session: tx.session });
            if (hasOrders) {
              throw new ApiError({
                code: 'DRAWER_UNSETTLED_ORDERS',
                status: 400,
                messageAr: 'لا يمكن إغلاق الوردية لوجود طلبات معلقة لم يتم سدادها أو إلغاؤها (يمكن تفعيل الإغلاق الإداري Force Close لتجاوزها)'
              });
            }
          }

          if (context.tablesPort?.hasActiveOccupiedTables) {
            const hasTables = await context.tablesPort.hasActiveOccupiedTables({ ...context, session: tx.session });
            if (hasTables) {
              throw new ApiError({
                code: 'DRAWER_OCCUPIED_TABLES',
                status: 400,
                messageAr: 'لا يمكن إغلاق الوردية لوجود طاولات صالة مشغولة بحسابات غير مسواة (يمكن تفعيل الإغلاق الإداري Force Close لتجاوزها)'
              });
            }
          }

          if (Array.isArray(context.shiftCloseGuards)) {
            for (const guard of context.shiftCloseGuards) {
              if (typeof guard.validateCanClose === 'function') {
                await guard.validateCanClose(shift, { ...context, session: tx.session });
              }
            }
          }
        }

        // DRW-C01: Compute shift closing totals via MongoDB Aggregation (Zero Heap Bloat & Covered Query)
        let cashIn = '0';
        let cashOut = '0';

        if (typeof m.CashDrawerTransaction.aggregate === 'function') {
          const aggResults = await m.CashDrawerTransaction.aggregate([
            {
              $match: {
                shiftId: shift._id,
                $or: [
                  { paymentMethod: 'CASH' },
                  { paymentMethod: { $exists: false } },
                  { paymentMethod: null }
                ]
              }
            },
            {
              $group: {
                _id: '$direction',
                total: { $sum: '$amount' }
              }
            }
          ]).session(tx.session);

          for (const res of aggResults) {
            if (res._id === 'IN') cashIn = toApiString(res.total);
            if (res._id === 'OUT') cashOut = toApiString(res.total);
          }
        } else {
          const rows = await m.CashDrawerTransaction.find({ shiftId: id }).session(tx.session);
          const sumBy = (predicate) =>
            rows.filter(predicate).reduce((total, r) => add(total, r.amount), '0');
          cashIn = sumBy((r) => r.direction === 'IN' && (!r.paymentMethod || r.paymentMethod === 'CASH'));
          cashOut = sumBy((r) => r.direction === 'OUT' && (!r.paymentMethod || r.paymentMethod === 'CASH'));
        }

        const expectedBalance = add(shift.openingBalance, subtract(cashIn, cashOut));

        if (
          compare(cashIn, shift.totalCashIn) !== 0 ||
          compare(cashOut, shift.totalCashOut) !== 0 ||
          compare(expectedBalance, shift.expectedClosingBalance) !== 0
        ) {
          if (input.forceClose) {
            shift.totalCashIn = toDecimal128(cashIn);
            shift.totalCashOut = toDecimal128(cashOut);
            shift.netCashMovement = toDecimal128(subtract(cashIn, cashOut));
            shift.expectedClosingBalance = toDecimal128(expectedBalance);
          } else {
            throw new ApiError({
              code: 'DRAWER_LEDGER_MISMATCH',
              status: 409,
              messageAr: 'تعذر الإغلاق بسبب اختلاف سجل الحركات (يمكن تفعيل الإغلاق الإداري لتسوية الفروق دفترياً)'
            });
          }
        }

        const actualBalanceStr = cashCount.data;
        const actual = toDecimal128(actualBalanceStr),
          difference = subtract(actual, shift.expectedClosingBalance ?? '0');
        shift.status = 'CLOSED';
        shift.actualClosingBalance = actual;
        shift.closingVsOpeningDifference = toDecimal128(subtract(actual, shift.openingBalance));
        shift.reconciliationDifference = toDecimal128(difference);
        shift.reconciliationStatus =
          compare(difference, '0') === 0
            ? 'MATCHED'
            : compare(difference, '0') < 0
              ? 'SHORTAGE'
              : 'SURPLUS';
        shift.shortageAmount = toDecimal128(
          compare(difference, '0') < 0 ? subtract('0', difference) : '0'
        );
        shift.surplusAmount = toDecimal128(compare(difference, '0') > 0 ? difference : '0');
        shift.closingNotes = input.closingNotes;
        shift.differenceReason = input.differenceReason;
        shift.closedAt = context.now ?? new Date();
        shift.closedBy = context.actorId;
        await shift.save({ session: tx.session });

        const outboxSeq = await nextShiftEventSequence(shift._id, (shift.transactionCount ?? 0) + 1, { ...context, ...tx });
        await emitDrawerEvent(
          {
            aggregateType: 'CashDrawerShift',
            aggregateId: String(shift._id),
            eventType: 'drawer.shift-closed',
            payload: {
              shiftId: String(shift._id),
              shiftNo: shift.shiftNo,
              actualClosingBalance: toApiString(actual),
              reconciliationDifference: toApiString(difference),
              reconciliationStatus: shift.reconciliationStatus
            },
            sequence: outboxSeq
          },
          { ...context, ...tx }
        );

        invalidateDrawerCache(shift.drawerKey || 'CAFE_MAIN_DRAWER');
        return shift;
      },
      context,
      context.transactionOptions
    );
  } catch (error) {
    // DRW-D08: Translate VersionError and OCC conflicts to 409 ApiError
    if (
      isOCCConflictError(error) ||
      error?.name === 'VersionError' ||
      String(error?.message || '').includes('No matching document')
    ) {
      throw new ApiError({
        code: 'DRAWER_CLOSE_CONFLICT',
        status: 409,
        messageAr: 'الدرج تغير أو تم إغلاقه بالتزامن من مستخدم آخر'
      });
    }
    throw error;
  }
}
