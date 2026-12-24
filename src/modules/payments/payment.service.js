import { Prisma } from '@prisma/client';
import { HttpError } from '../../errors.js';

function sameEvent(existing, event, amount) {
  const matches = existing.orderId === event.data.order_id
    && existing.eventType === event.type
    && existing.amount.equals(amount);
  if (!matches) {
    throw new HttpError(409, 'PAYMENT_EVENT_CONFLICT', 'Provider event ID was already used with a different payload');
  }
  return { duplicate: true, alreadyPaid: false };
}

async function findExistingEvent(prisma, eventId) {
  return prisma.paymentEvent.findUnique({ where: { providerEventId: eventId } });
}

export async function processPaymentEvent(prisma, event) {
  const amount = new Prisma.Decimal((Math.round(event.data.amount * 100) / 100).toFixed(2));
  const existing = await findExistingEvent(prisma, event.id);
  if (existing) return sameEvent(existing, event, amount);

  const order = await prisma.order.findUnique({ where: { id: event.data.order_id } });
  if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order was not found');
  if (!order.total.equals(amount)) {
    throw new HttpError(409, 'PAYMENT_AMOUNT_MISMATCH', 'Payment amount does not match the order total');
  }
  if (order.status === 'CANCELLED') {
    throw new HttpError(409, 'ORDER_CANCELLED', 'Payment for a cancelled order requires manual resolution');
  }

  try {
    return await prisma.$transaction(async (transaction) => {
      await transaction.paymentEvent.create({
        data: {
          providerEventId: event.id,
          orderId: order.id,
          eventType: event.type,
          amount: amount.toFixed(2),
        },
      });

      const update = await transaction.order.updateMany({
        where: { id: order.id, status: { not: 'CANCELLED' }, paymentStatus: 'PENDING' },
        data: { paymentStatus: 'SUCCEEDED' },
      });

      if (update.count === 0) {
        const currentOrder = await transaction.order.findUnique({ where: { id: order.id } });
        if (!currentOrder) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order was not found');
        if (currentOrder.status === 'CANCELLED') {
          throw new HttpError(409, 'ORDER_CANCELLED', 'Payment for a cancelled order requires manual resolution');
        }
        if (currentOrder.paymentStatus !== 'SUCCEEDED') {
          throw new HttpError(409, 'ORDER_CHANGED', 'Order changed while payment was being processed');
        }
        return { duplicate: false, alreadyPaid: true };
      }

      return { duplicate: false, alreadyPaid: false };
    });
  } catch (error) {
    if (error?.code !== 'P2002') throw error;

    // Concurrent deliveries of one provider event race on this unique index.
    const winner = await findExistingEvent(prisma, event.id);
    if (!winner) throw error;
    return sameEvent(winner, event, amount);
  }
}
