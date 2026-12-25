import { createHash } from 'node:crypto';
import { HttpError } from '../../errors.js';
import { normalizeOrderInput } from './order.schema.js';
import { scheduleDispatch } from '../dispatch/dispatch.service.js';
import { logger } from '../../logger.js';

const lockOrder = (tx, orderId) => tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
const lockRider = (tx, riderId) => tx.$queryRaw`SELECT "id" FROM "Rider" WHERE "id" = ${riderId} FOR UPDATE`;

function fingerprintOrder(input) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

export function serializeOrder(order) {
  return {
    id: order.id,
    customer_id: order.customerId,
    restaurant_id: order.restaurantId,
    assigned_rider_id: order.assignedRiderId,
    status: order.status,
    payment_status: order.paymentStatus,
    total: Number(order.total.toFixed(2)),
    delivery_lat: order.deliveryLatitude,
    delivery_lng: order.deliveryLongitude,
    accepted_at: order.acceptedAt?.toISOString() ?? null,
    ready_at: order.readyAt?.toISOString() ?? null,
    picked_up_at: order.pickedUpAt?.toISOString() ?? null,
    delivered_at: order.deliveredAt?.toISOString() ?? null,
    cancelled_at: order.cancelledAt?.toISOString() ?? null,
    created_at: order.createdAt.toISOString(),
    updated_at: order.updatedAt.toISOString(),
  };
}

function sameFingerprint(order, fingerprint) {
  if (order.requestFingerprint !== fingerprint) {
    throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key was already used with a different request');
  }
  return { order, replay: true };
}

export async function createOrder(prisma, customerId, idempotencyKey, requestInput) {
  const normalized = normalizeOrderInput(requestInput);
  const requestFingerprint = fingerprintOrder(normalized);
  const uniqueWhere = { customerId_idempotencyKey: { customerId, idempotencyKey } };

  const existing = await prisma.order.findUnique({ where: uniqueWhere });
  if (existing) return sameFingerprint(existing, requestFingerprint);

  const restaurant = await prisma.restaurant.findUnique({ where: { id: normalized.restaurantId }, select: { id: true } });
  if (!restaurant) throw new HttpError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant was not found');

  try {
    const order = await prisma.order.create({
      data: {
        customerId,
        restaurantId: normalized.restaurantId,
        total: normalized.total,
        deliveryLatitude: normalized.deliveryLatitude,
        deliveryLongitude: normalized.deliveryLongitude,
        idempotencyKey,
        requestFingerprint,
      },
    });
    return { order, replay: false };
  } catch (error) {
    if (error?.code !== 'P2002') throw error;

    // The unique (customerId, idempotencyKey) index resolves simultaneous first requests.
    const winner = await prisma.order.findUnique({ where: uniqueWhere });
    if (!winner) throw error;
    return sameFingerprint(winner, requestFingerprint);
  }
}

export async function getOrder(prisma, orderId, actor) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order was not found');

  const canRead = actor.role === 'ADMIN'
    || (actor.role === 'CUSTOMER' && actor.id === order.customerId)
    || (actor.role === 'RESTAURANT' && actor.id === order.restaurantId)
    || (actor.role === 'RIDER' && actor.id === order.assignedRiderId);
  if (!canRead) throw new HttpError(403, 'FORBIDDEN', 'This account cannot access this order');

  return serializeOrder(order);
}

function checkStatusPermission(order, targetStatus, actor) {
  if (targetStatus === 'ACCEPTED' || targetStatus === 'READY') {
    if (actor.role !== 'RESTAURANT' || actor.id !== order.restaurantId) {
      throw new HttpError(403, 'FORBIDDEN', 'Only the responsible restaurant can update this status');
    }
    return;
  }

  if (targetStatus === 'PICKED_UP' || targetStatus === 'DELIVERED') {
    if (actor.role !== 'RIDER' || actor.id !== order.assignedRiderId) {
      throw new HttpError(403, 'FORBIDDEN', 'Only the assigned rider can update this status');
    }
    return;
  }

  const canCancel = actor.role === 'ADMIN'
    || (actor.role === 'CUSTOMER' && actor.id === order.customerId)
    || (actor.role === 'RESTAURANT' && actor.id === order.restaurantId);
  if (!canCancel) throw new HttpError(403, 'FORBIDDEN', 'This account cannot cancel this order');
}

const transitions = {
  ACCEPTED: { from: 'PLACED', timestamp: 'acceptedAt' },
  READY: { from: 'ACCEPTED', timestamp: 'readyAt' },
  PICKED_UP: { from: 'READY', timestamp: 'pickedUpAt' },
  DELIVERED: { from: 'PICKED_UP', timestamp: 'deliveredAt' },
};

export async function updateOrderStatus(prisma, orderId, targetStatus, actor, queue, publishTracking) {
  const updated = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order was not found');
    checkStatusPermission(order, targetStatus, actor);

    let data = { status: targetStatus };
    if (targetStatus === 'CANCELLED') {
      if (!['PLACED', 'ACCEPTED', 'READY'].includes(order.status)) {
        throw new HttpError(409, 'INVALID_ORDER_TRANSITION', 'This order can no longer be cancelled');
      }
      const offers = await tx.deliveryOffer.findMany({ where: { orderId, status: 'PENDING' }, select: { riderId: true } });
      const riderIds = [...new Set([...offers.map((offer) => offer.riderId), ...(order.assignedRiderId ? [order.assignedRiderId] : [])])].sort();
      for (const riderId of riderIds) await lockRider(tx, riderId);
      await tx.deliveryOffer.updateMany({ where: { orderId, status: 'PENDING' }, data: { status: 'CANCELLED' } });
      if (order.assignedRiderId && order.status === 'READY') {
        await tx.rider.updateMany({ where: { id: order.assignedRiderId, activeAssignments: { gt: 0 } }, data: { activeAssignments: { decrement: 1 } } });
      }
      data.cancelledAt = new Date();
    } else {
      const transition = transitions[targetStatus];
      if (order.status !== transition.from) {
        throw new HttpError(409, 'INVALID_ORDER_TRANSITION', `Order cannot move from ${order.status} to ${targetStatus}`);
      }
      if (targetStatus === 'ACCEPTED' && order.paymentStatus !== 'SUCCEEDED') {
        throw new HttpError(409, 'PAYMENT_REQUIRED', 'Restaurant can accept an order only after payment succeeds');
      }
      if (targetStatus === 'PICKED_UP' || targetStatus === 'DELIVERED') {
        await lockRider(tx, order.assignedRiderId);
      }
      data[transition.timestamp] = new Date();
      if (targetStatus === 'DELIVERED' && order.assignedRiderId) {
        await tx.rider.updateMany({ where: { id: order.assignedRiderId, activeAssignments: { gt: 0 } }, data: { activeAssignments: { decrement: 1 } } });
      }
    }

    return tx.order.update({ where: { id: orderId }, data });
  });

  if (targetStatus === 'READY') {
    const queueError = await scheduleDispatch(queue, updated.id);
    if (queueError?.error) logger.warn({ orderId: updated.id, err: queueError.error }, 'Dispatch enqueue failed; reconciliation will retry');
  }
  if (publishTracking) await publishTracking({ type: 'order.status', orderId: updated.id, status: updated.status });
  return serializeOrder(updated);
}
