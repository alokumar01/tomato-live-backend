import { HttpError } from '../../errors.js';
import { env } from '../../config/env.js';

export const riderLocationsKey = 'riders:locations';
export const riderHeartbeatTtlSeconds = 60;

export function riderHeartbeatKey(riderId) {
  return `rider:${riderId}:heartbeat`;
}

export function riderLastSeenKey(riderId) {
  return `rider:${riderId}:last-seen`;
}

function redisUnavailable() {
  return new HttpError(503, 'REDIS_UNAVAILABLE', 'Rider location is temporarily unavailable');
}

function checkCommandResults(results) {
  if (!Array.isArray(results)) throw redisUnavailable();
  const failedCommand = results.find(([error]) => error);
  if (failedCommand) throw redisUnavailable();
}

async function writeLocations(redis, riderIds, longitude, latitude) {
  if (riderIds.length === 0) return;
  const seenAt = String(Date.now());

  try {
    const transaction = redis.multi();
    for (const riderId of riderIds) {
      transaction.geoadd(riderLocationsKey, longitude, latitude, riderId);
      transaction.set(riderLastSeenKey(riderId), seenAt);
      transaction.set(riderHeartbeatKey(riderId), '1', 'EX', riderHeartbeatTtlSeconds);
    }
    checkCommandResults(await transaction.exec());
  } catch {
    throw redisUnavailable();
  }

  return seenAt;
}

export async function updateRiderLocation(redis, riderId, latitude, longitude) {
  const lastSeen = await writeLocations(redis, [riderId], longitude, latitude);
  return {
    rider_id: riderId,
    lat: latitude,
    lng: longitude,
    online: true,
    last_seen_at: new Date(Number(lastSeen)).toISOString(),
  };
}

export function initializeRiderLocations(redis, riderIds, latitude, longitude) {
  return writeLocations(redis, riderIds, longitude, latitude);
}

export async function isRiderOnline(redis, riderId) {
  try {
    return (await redis.exists(riderHeartbeatKey(riderId))) === 1;
  } catch {
    throw redisUnavailable();
  }
}

export async function getRiderLocation(redis, riderId) {
  let results;
  try {
    results = await redis.pipeline()
      .geopos(riderLocationsKey, riderId)
      .exists(riderHeartbeatKey(riderId))
      .get(riderLastSeenKey(riderId))
      .exec();
  } catch {
    throw redisUnavailable();
  }
  checkCommandResults(results);

  const position = results[0][1]?.[0];
  const online = results[1][1] === 1;
  const lastSeen = results[2][1];
  return {
    riderId,
    latitude: online && position ? Number(position[1]) : null,
    longitude: online && position ? Number(position[0]) : null,
    online,
    lastSeenAt: lastSeen ? new Date(Number(lastSeen)).toISOString() : null,
  };
}

export async function findNearbyOnlineRiders(redis, latitude, longitude, radiusKm = env.RIDER_SEARCH_RADIUS_KM) {
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 85.05112878
    || !Number.isFinite(longitude) || Math.abs(longitude) > 180
    || !Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 100) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Search coordinates or radius are invalid');
  }

  let matches;
  try {
    matches = await redis.call(
      'GEOSEARCH', riderLocationsKey,
      'FROMLONLAT', longitude, latitude,
      'BYRADIUS', radiusKm, 'km',
      'ASC', 'WITHDIST',
      'COUNT', 100,
    );
  } catch {
    throw redisUnavailable();
  }

  if (!matches.length) return [];
  const pipeline = redis.pipeline();
  for (const [riderId] of matches) {
    pipeline.exists(riderHeartbeatKey(riderId));
    pipeline.get(riderLastSeenKey(riderId));
  }

  let heartbeatResults;
  try {
    heartbeatResults = await pipeline.exec();
  } catch {
    throw redisUnavailable();
  }
  checkCommandResults(heartbeatResults);

  const nearby = [];
  for (let index = 0; index < matches.length; index += 1) {
    const [riderId, distanceKm] = matches[index];
    const online = heartbeatResults[index * 2][1] === 1;
    if (!online) continue;
    const lastSeen = heartbeatResults[index * 2 + 1][1];
    nearby.push({ riderId, distanceKm: Number(distanceKm), lastSeenAt: new Date(Number(lastSeen)).toISOString() });
  }
  return nearby;
}
