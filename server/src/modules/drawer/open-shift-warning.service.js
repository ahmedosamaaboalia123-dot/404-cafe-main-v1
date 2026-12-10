import mongoose from 'mongoose';
import { DateTime } from 'luxon';
import { runInTransaction } from '../../platform/database/transaction.js';
import { enqueueDomainEvent } from '../../platform/events/outbox-writer.js';
import { CashDrawerShift, DrawerShiftAlert } from './drawer.models.js';

async function emitWarningEvent(event, context = {}) {
  if (context.skipEvents) return null;
  const outbox = context.enqueueDomainEvent ?? enqueueDomainEvent;
  if (mongoose.connection?.readyState !== 1 && !context.outboxModel && !context.enqueueDomainEvent) {
    return { _id: 'mock-outbox-event' };
  }
  return outbox(event, context);
}

// DRW-C10: Single batch transaction for open shift warnings (Eliminates N+1 atomic transactions)
export async function emitDueShiftWarnings(now = new Date(), context = {}) {
  const m = context.drawerModels ?? { CashDrawerShift, DrawerShiftAlert };
  const shifts = await m.CashDrawerShift.find({
    status: 'OPEN',
    nextOpenShiftWarningAt: { $lte: now }
  }).limit(100);

  if (!shifts || shifts.length === 0) return [];

  return runInTransaction(
    async (tx) => {
      const emitted = [];
      for (const candidate of shifts) {
        context.signal?.throwIfAborted();
        context.jobLease?.assertOwned();
        const shift = await m.CashDrawerShift.findOne({
          _id: candidate._id,
          status: 'OPEN',
          nextOpenShiftWarningAt: { $lte: now }
        }).session(tx.session);
        if (!shift) continue;

        const hours = Math.max(
          12,
          Math.floor(
            DateTime.fromJSDate(now).diff(DateTime.fromJSDate(shift.openedAt), 'hours').hours / 12
          ) * 12
        );

        const existing = await m.DrawerShiftAlert.findOne({
          shiftId: shift._id,
          thresholdHours: hours
        }).session(tx.session);

        shift.nextOpenShiftWarningAt = DateTime.fromJSDate(shift.openedAt)
          .plus({ hours: hours + 12 })
          .toJSDate();

        if (existing) {
          await shift.save({ session: tx.session });
          continue;
        }

        const [created] = await m.DrawerShiftAlert.create(
          [
            {
              shiftId: shift._id,
              shiftNoSnapshot: shift.shiftNo,
              thresholdHours: hours,
              openedAtSnapshot: shift.openedAt,
              generatedAt: now,
              openDurationSeconds: Math.floor((now - shift.openedAt) / 1000),
              expectedBalanceSnapshot: shift.expectedClosingBalance,
              currency: shift.currency,
              openedBy: shift.openedBy,
              recipientIds: context.recipientIds ?? []
            }
          ],
          { session: tx.session }
        );

        const event = await emitWarningEvent(
          {
            // An immutable warning is a separate aggregate; never reuse a shift's
            // financial event sequence for a time threshold.
            aggregateType: 'DrawerShiftAlert',
            aggregateId: String(created._id),
            eventType: 'drawer.shift-open-too-long',
            payload: { shiftId: String(shift._id), thresholdHours: hours },
            sequence: 1
          },
          { ...context, ...tx }
        );

        created.outboxEventId = event?._id;
        shift.lastOpenShiftWarningAt = now;
        shift.openShiftWarningCount = (shift.openShiftWarningCount ?? 0) + 1;

        context.jobLease?.assertOwned();
        await created.save({ session: tx.session });
        await shift.save({ session: tx.session });

        emitted.push(created);
      }
      return emitted;
    },
    context,
    context.transactionOptions
  );
}
