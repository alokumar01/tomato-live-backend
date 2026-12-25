import { HttpError } from '../../errors.js';
import { getRiderLocation } from '../riders/rider.service.js';
import { calculateEtaSeconds } from './eta.js';

export async function getTrackingSnapshot(prisma, redis, orderId, actor) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { restaurant: { select: { latitude: true, longitude: true } } },
  });
  if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order was not found');
  if (actor.role !== 'ADMIN' && !(actor.role === 'CUSTOMER' && actor.id === order.customerId)) {
    throw new HttpError(403, 'FORBIDDEN', 'This account cannot track this order');
  }

  const terminal = order.status === 'DELIVERED' || order.status === 'CANCELLED';
  let riderOnline = order.assignedRiderId ? false : null;
  let location = null;
  let locationStatus = terminal ? 'terminal' : order.assignedRiderId ? 'offline' : 'unassigned';
  let riderLocation;

  if (order.assignedRiderId && !terminal) {
    try {
      const current = await getRiderLocation(redis, order.assignedRiderId);
      riderOnline = current.online;
      if (current.online && current.latitude !== null && current.longitude !== null) {
        riderLocation = { latitude: current.latitude, longitude: current.longitude };
        location = {
          lat: current.latitude,
          lng: current.longitude,
          last_seen: current.lastSeenAt ? Date.parse(current.lastSeenAt) : null,
        };
        locationStatus = 'live';
      } else {
        riderOnline = false;
        locationStatus = 'offline';
      }
    } catch (error) {
      if (error?.code !== 'REDIS_UNAVAILABLE') throw error;
      riderOnline = null;
      locationStatus = 'unavailable';
    }
  }

  const etaSeconds = calculateEtaSeconds({
    status: order.status,
    riderId: order.assignedRiderId,
    riderOnline,
    riderLocation,
    restaurantLocation: { latitude: order.restaurant.latitude, longitude: order.restaurant.longitude },
    deliveryLocation: { latitude: order.deliveryLatitude, longitude: order.deliveryLongitude },
  });

  return {
    order_id: order.id,
    status: order.status,
    payment_status: order.paymentStatus,
    rider_id: order.assignedRiderId,
    rider_online: riderOnline,
    location_status: locationStatus,
    location,
    eta_seconds: etaSeconds,
    eta_minutes: etaSeconds === null ? null : Math.ceil(etaSeconds / 60),
    updated_at: order.updatedAt.toISOString(),
  };
}
