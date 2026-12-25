import { env } from '../../config/env.js';

const earthRadiusKm = 6_371;

export function haversineDistanceKm(from, to) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(to.latitude - from.latitude);
  const longitudeDelta = radians(to.longitude - from.longitude);
  const fromLatitude = radians(from.latitude);
  const toLatitude = radians(to.latitude);
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(fromLatitude) * Math.cos(toLatitude) * Math.sin(longitudeDelta / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.sqrt(Math.min(1, a)));
}

export function calculateEtaSeconds({
  status,
  riderId,
  riderOnline,
  riderLocation,
  restaurantLocation,
  deliveryLocation,
}, {
  averageSpeedKmh = env.ETA_AVERAGE_SPEED_KMH,
  roadDistanceMultiplier = env.ETA_ROAD_DISTANCE_MULTIPLIER,
} = {}) {
  if (status === 'DELIVERED') return 0;
  if (status === 'CANCELLED' || !riderId || !riderOnline || !riderLocation) return null;
  if (!Number.isFinite(averageSpeedKmh) || averageSpeedKmh <= 0
    || !Number.isFinite(roadDistanceMultiplier) || roadDistanceMultiplier <= 0) return null;

  let distanceKm;
  if (status === 'READY') {
    if (!restaurantLocation || !deliveryLocation) return null;
    distanceKm = haversineDistanceKm(riderLocation, restaurantLocation)
      + haversineDistanceKm(restaurantLocation, deliveryLocation);
  } else if (status === 'PICKED_UP') {
    if (!deliveryLocation) return null;
    distanceKm = haversineDistanceKm(riderLocation, deliveryLocation);
  } else {
    return null;
  }

  return Math.max(0, Math.ceil((distanceKm * roadDistanceMultiplier / averageSpeedKmh) * 3_600));
}
