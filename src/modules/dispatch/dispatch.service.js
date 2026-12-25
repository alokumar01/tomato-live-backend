import { HttpError } from '../../errors.js';
import { enqueueDispatch, enqueueOfferExpiry } from '../../queues/dispatch.queue.js';
import { findNearbyOnlineRiders } from '../riders/rider.service.js';

const lockOrderSql = (tx, orderId) => tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
const lockRiderSql = (tx, riderId) => tx.$queryRaw`SELECT "id" FROM "Rider" WHERE "id" = ${riderId} FOR UPDATE`;

export async function scheduleDispatch(queue, orderId) {
  if (!queue) return;
  try {
    await enqueueDispatch(queue, orderId);
  } catch (error) {
    // READY is already durable. Worker reconciliation will enqueue it again.
    return { error };
  }
  return undefined;
}

export async function dispatchOrder(prisma, redis, queue, orderId) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { restaurant: { select: { latitude: true, longitude: true } } },
  });
  if (!order || order.status !== 'READY' || order.paymentStatus !== 'SUCCEEDED' || order.assignedRiderId) return null;
  if (order.dispatchNextAttemptAt && order.dispatchNextAttemptAt > new Date()) return null;

  const candidates = await findNearbyOnlineRiders(redis, order.restaurant.latitude, order.restaurant.longitude);
  const history = await prisma.deliveryOffer.findMany({ where: { orderId }, select: { riderId: true, createdAt: true } });
  const lastOfferedAt = new Map();
  for (const item of history) {
    if (!lastOfferedAt.has(item.riderId) || item.createdAt > lastOfferedAt.get(item.riderId)) lastOfferedAt.set(item.riderId, item.createdAt);
  }
  const neverTried = candidates.filter(({ riderId }) => !lastOfferedAt.has(riderId));
  const afterCooldown = candidates.filter(({ riderId }) => {
    const lastOffered = lastOfferedAt.get(riderId);
    return lastOffered && Date.now() - lastOffered.getTime() >= 60_000;
  });
  // Try everyone once before allowing a rider to receive another offer after a 60-second cooldown.
  const eligibleCandidates = neverTried.length ? neverTried : afterCooldown;
  for (const candidate of eligibleCandidates) {
    const offer = await prisma.$transaction(async (tx) => {
      await lockOrderSql(tx, orderId);
      const current = await tx.order.findUnique({ where: { id: orderId } });
      if (!current || current.status !== 'READY' || current.paymentStatus !== 'SUCCEEDED' || current.assignedRiderId) return null;
      const existing = await tx.deliveryOffer.findFirst({ where: { orderId, status: 'PENDING' } });
      if (existing) return null;

      await lockRiderSql(tx, candidate.riderId);
      const rider = await tx.rider.findUnique({ where: { id: candidate.riderId } });
      if (!rider) return undefined;
      const pendingOffers = await tx.deliveryOffer.count({
        where: { riderId: rider.id, status: 'PENDING', expiresAt: { gt: new Date() } },
      });
      if (rider.activeAssignments + pendingOffers >= rider.capacity) return undefined;

      const createdAt = new Date();
      const offer = await tx.deliveryOffer.create({
        data: { orderId, riderId: rider.id, createdAt, expiresAt: new Date(createdAt.getTime() + 30_000) },
      });
      await tx.order.update({ where: { id: orderId }, data: { dispatchAttemptCount: 0, dispatchNextAttemptAt: null } });
      return offer;
    });

    if (offer === null) return null;
    if (!offer) continue;
    try {
      await enqueueOfferExpiry(queue, offer.id, offer.expiresAt);
    } catch {
      // Reconciliation notices the persisted deadline and schedules expiry.
    }
    return offer;
  }
  await prisma.$transaction(async (tx) => {
    await lockOrderSql(tx, orderId);
    const current = await tx.order.findUnique({ where: { id: orderId } });
    if (!current || current.status !== 'READY' || current.assignedRiderId) return;
    const attempt = current.dispatchAttemptCount + 1;
    const delayMs = Math.min(30_000 * (2 ** Math.min(attempt - 1, 4)), 5 * 60_000);
    await tx.order.update({
      where: { id: orderId },
      data: { dispatchAttemptCount: attempt, dispatchNextAttemptAt: new Date(Date.now() + delayMs) },
    });
  });
  throw new HttpError(503, 'NO_RIDER_AVAILABLE', 'No online rider with available capacity was found');
}

export async function listRiderOffers(prisma, riderId) {
  const now = new Date();
  const offers = await prisma.deliveryOffer.findMany({
    where: { riderId, status: 'PENDING', expiresAt: { gt: now }, order: { status: 'READY', paymentStatus: 'SUCCEEDED', assignedRiderId: null } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, orderId: true },
  });
  return { offers: offers.map((offer) => ({ offer_id: offer.id, order_id: offer.orderId })) };
}

export async function acceptOffer(prisma, redis, riderId, offerId) {
  const initialOffer = await prisma.deliveryOffer.findUnique({ where: { id: offerId } });
  if (!initialOffer) throw new HttpError(404, 'OFFER_NOT_FOUND', 'Delivery offer was not found');
  if (initialOffer.riderId !== riderId) throw new HttpError(403, 'FORBIDDEN', 'This offer belongs to another rider');
  if (initialOffer.status === 'ACCEPTED') {
    const acceptedOrder = await prisma.order.findUnique({ where: { id: initialOffer.orderId } });
    if (acceptedOrder?.assignedRiderId === riderId) return { accepted: true, duplicate: true, order: acceptedOrder };
  }
  // Redis is only the short-lived online check. PostgreSQL owns assignment and capacity.
  const { isRiderOnline } = await import('../riders/rider.service.js');
  if (!(await isRiderOnline(redis, riderId))) {
    throw new HttpError(409, 'RIDER_OFFLINE', 'Rider must be online to accept an offer');
  }

  const result = await prisma.$transaction(async (tx) => {
    const offerSnapshot = await tx.deliveryOffer.findUnique({ where: { id: offerId } });
    if (!offerSnapshot) throw new HttpError(404, 'OFFER_NOT_FOUND', 'Delivery offer was not found');
    if (offerSnapshot.riderId !== riderId) throw new HttpError(403, 'FORBIDDEN', 'This offer belongs to another rider');

    await lockOrderSql(tx, offerSnapshot.orderId);
    await lockRiderSql(tx, riderId);
    const [offer, order, rider] = await Promise.all([
      tx.deliveryOffer.findUnique({ where: { id: offerId } }),
      tx.order.findUnique({ where: { id: offerSnapshot.orderId } }),
      tx.rider.findUnique({ where: { id: riderId } }),
    ]);
    if (!offer || !order || !rider) throw new HttpError(404, 'OFFER_NOT_FOUND', 'Delivery offer was not found');
    if (offer.status === 'ACCEPTED' && order.assignedRiderId === riderId) {
      return { accepted: true, duplicate: true, order };
    }
    if (offer.status !== 'PENDING') throw new HttpError(409, 'OFFER_NOT_ACTIONABLE', 'This offer is no longer pending');

    const [{ now }] = await tx.$queryRaw`SELECT clock_timestamp() AS "now"`;
    if (offer.expiresAt <= now) {
      await tx.deliveryOffer.update({ where: { id: offerId }, data: { status: 'EXPIRED' } });
      return { expired: true };
    }
    if (!order || order.status !== 'READY' || order.paymentStatus !== 'SUCCEEDED' || order.assignedRiderId) {
      throw new HttpError(409, 'ORDER_NOT_ASSIGNABLE', 'The order is no longer available for assignment');
    }
    const pendingOffers = await tx.deliveryOffer.count({
      where: { riderId, status: 'PENDING', expiresAt: { gt: now } },
    });
    if (rider.activeAssignments + pendingOffers > rider.capacity) {
      throw new HttpError(409, 'RIDER_AT_CAPACITY', 'Rider has no available delivery capacity');
    }

    await tx.order.update({ where: { id: order.id }, data: { assignedRiderId: riderId } });
    await tx.rider.update({ where: { id: riderId }, data: { activeAssignments: { increment: 1 } } });
    await tx.deliveryOffer.update({ where: { id: offerId }, data: { status: 'ACCEPTED', acceptedAt: now } });
    await tx.deliveryOffer.updateMany({ where: { orderId: order.id, status: 'PENDING', id: { not: offerId } }, data: { status: 'CANCELLED' } });
    return { accepted: true, duplicate: false, order: { ...order, assignedRiderId: riderId } };
  });
  if (result?.expired) throw new HttpError(409, 'OFFER_EXPIRED', 'This delivery offer has expired');
  return result;
}

export async function expireOffer(prisma, queue, offerId) {
  const result = await prisma.$transaction(async (tx) => {
    const snapshot = await tx.deliveryOffer.findUnique({ where: { id: offerId } });
    if (!snapshot) return null;
    await lockOrderSql(tx, snapshot.orderId);
    await lockRiderSql(tx, snapshot.riderId);
    const offer = await tx.deliveryOffer.findUnique({ where: { id: offerId } });
    if (!offer || offer.status !== 'PENDING') return null;
    const [{ now }] = await tx.$queryRaw`SELECT clock_timestamp() AS "now"`;
    if (offer.expiresAt > now) return { retryAt: offer.expiresAt };
    await tx.deliveryOffer.update({ where: { id: offerId }, data: { status: 'EXPIRED' } });
    const order = await tx.order.findUnique({ where: { id: offer.orderId } });
    return { orderId: order?.id, dispatch: order?.status === 'READY' && !order.assignedRiderId };
  });

  if (result?.retryAt) return enqueueOfferExpiry(queue, offerId, result.retryAt);
  if (result?.dispatch) await enqueueDispatch(queue, result.orderId);
  return result;
}

export async function reconcileDispatch(prisma, queue) {
  const readyOrders = await prisma.order.findMany({
    where: { status: 'READY', paymentStatus: 'SUCCEEDED', assignedRiderId: null, OR: [{ dispatchNextAttemptAt: null }, { dispatchNextAttemptAt: { lte: new Date() } }], deliveryOffers: { none: { status: 'PENDING', expiresAt: { gt: new Date() } } } },
    select: { id: true }, take: 100, orderBy: { readyAt: 'asc' },
  });
  for (const order of readyOrders) await enqueueDispatch(queue, order.id);

  const expiredOffers = await prisma.deliveryOffer.findMany({
    where: { status: 'PENDING', expiresAt: { lte: new Date() } }, select: { id: true, expiresAt: true }, take: 100,
  });
  for (const offer of expiredOffers) await enqueueOfferExpiry(queue, offer.id, offer.expiresAt);
  return { ready: readyOrders.length, expired: expiredOffers.length };
}
