import { HttpError } from '../../errors.js';
import { getTrackingSnapshot } from '../tracking/tracking.service.js';
import { emptyToolArgumentsSchema } from './support.schema.js';

const toolNames = new Set(['get_order_status', 'get_tracking_info', 'classify_delay']);
const maxToolCalls = 3;
const minutes = (value) => Math.max(0, Math.floor((Date.now() - value.getTime()) / 60_000));

async function loadAuthorizedOrder(prisma, orderId, actor) {
  if (!['CUSTOMER', 'ADMIN'].includes(actor.role)) {
    throw new HttpError(403, 'FORBIDDEN', 'Only the order customer or an administrator can use order support');
  }
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order was not found');
  if (actor.role === 'CUSTOMER' && actor.id !== order.customerId) {
    throw new HttpError(403, 'FORBIDDEN', 'This account cannot access this order');
  }
  return order;
}

async function getOrderStatus(prisma, orderId) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: {
    status: true, paymentStatus: true, createdAt: true, acceptedAt: true, readyAt: true,
    pickedUpAt: true, deliveredAt: true, assignedRiderId: true, updatedAt: true,
  } });
  return {
    status: order.status,
    payment_status: order.paymentStatus,
    assigned_rider: Boolean(order.assignedRiderId),
    created_at: order.createdAt.toISOString(),
    accepted_at: order.acceptedAt?.toISOString() ?? null,
    ready_at: order.readyAt?.toISOString() ?? null,
    picked_up_at: order.pickedUpAt?.toISOString() ?? null,
    delivered_at: order.deliveredAt?.toISOString() ?? null,
    updated_at: order.updatedAt.toISOString(),
  };
}

async function classifyDelay(prisma, redis, orderId, actor, thresholds) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  const pendingOffers = await prisma.deliveryOffer.count({ where: { orderId, status: 'PENDING', expiresAt: { gt: new Date() } } });
  const expiredOffers = await prisma.deliveryOffer.count({ where: { orderId, status: 'EXPIRED' } });
  const tracking = await getTrackingSnapshot(prisma, redis, orderId, actor);
  const base = { classification: 'unknown', reason: 'Available records do not establish a delay reason', age_minutes: null };

  if (order.paymentStatus !== 'SUCCEEDED' && order.status === 'PLACED') {
    return { classification: 'payment_pending', reason: 'Payment has not succeeded, so restaurant preparation has not started', age_minutes: minutes(order.createdAt) };
  }
  if (order.status === 'ACCEPTED' && order.acceptedAt) {
    const age = minutes(order.acceptedAt);
    return age >= thresholds.preparation
      ? { classification: 'restaurant_preparation_delay', reason: 'Order remains in preparation beyond the configured threshold', age_minutes: age }
      : { classification: 'no_known_delay', reason: 'Order is within the configured preparation threshold', age_minutes: age };
  }
  if (order.status === 'READY' && !order.assignedRiderId && order.readyAt) {
    const age = minutes(order.readyAt);
    if (pendingOffers > 0) return { classification: 'rider_offer_pending', reason: 'Dispatch has an unexpired rider offer awaiting a response', age_minutes: age };
    if (expiredOffers > 0) return { classification: 'dispatch_offer_expired', reason: 'Recorded rider offers expired and no rider is assigned', age_minutes: age };
    return age >= thresholds.assignment
      ? { classification: 'rider_assignment_delay', reason: 'No rider is assigned beyond the configured assignment threshold', age_minutes: age }
      : { classification: 'no_known_delay', reason: 'Order is within the configured rider assignment threshold', age_minutes: age };
  }
  if (order.assignedRiderId && tracking.rider_online === false && !['DELIVERED', 'CANCELLED'].includes(order.status)) {
    return { classification: 'rider_offline', reason: 'The assigned rider heartbeat is not current', age_minutes: null };
  }
  if (order.status === 'PICKED_UP' && order.pickedUpAt) {
    const age = minutes(order.pickedUpAt);
    return age >= thresholds.delivery
      ? { classification: 'delivery_in_progress_over_threshold', reason: 'Delivery has been in progress beyond the configured threshold; no traffic cause is available', age_minutes: age }
      : { classification: 'no_known_delay', reason: 'Delivery is within the configured in-progress threshold', age_minutes: age };
  }
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
    return { classification: 'terminal', reason: `Order is ${order.status.toLowerCase()}`, age_minutes: null };
  }
  return base;
}

async function executeTool(name, prisma, redis, orderId, actor, thresholds) {
  if (name === 'get_order_status') return getOrderStatus(prisma, orderId);
  if (name === 'get_tracking_info') {
    const snapshot = await getTrackingSnapshot(prisma, redis, orderId, actor);
    return {
      status: snapshot.status,
      rider_assigned: Boolean(snapshot.rider_id),
      rider_online: snapshot.rider_online,
      location_status: snapshot.location_status,
      location: snapshot.location,
      eta_minutes: snapshot.eta_minutes,
      updated_at: snapshot.updated_at,
    };
  }
  if (name === 'classify_delay') return classifyDelay(prisma, redis, orderId, actor, thresholds);
  throw new HttpError(502, 'AI_INVALID_TOOL', 'AI requested an unsupported tool');
}

function deterministicAnswer(facts) {
  const status = facts.get_order_status?.status ?? 'unavailable';
  const payment = facts.get_order_status?.payment_status ?? 'unavailable';
  const tracking = facts.get_tracking_info;
  const delay = facts.classify_delay;
  const locationText = tracking?.location_status === 'live' && tracking.location
    ? `The latest rider location is ${tracking.location.lat}, ${tracking.location.lng}.`
    : 'A live rider location is not available.';
  const etaText = Number.isInteger(tracking?.eta_minutes)
    ? `The current estimated travel time is ${tracking.eta_minutes} minutes; it is an estimate, not a promise.`
    : 'A current travel estimate is not available.';
  return `Your order status is ${status}; payment is ${payment}. ${locationText} ${etaText} Delay assessment: ${delay?.reason ?? 'not available from current records'}.`;
}

export async function askOrderSupport({ prisma, redis, provider, orderId, question, actor, thresholds }) {
  await loadAuthorizedOrder(prisma, orderId, actor);
  const facts = {};
  const toolCalls = [];
  const modelToolCalls = [];
  let answer;
  let providerFailure = null;

  if (provider) {
    try {
      let contents = [{ role: 'user', parts: [{ text: `Customer question: ${question}\nRequested order: the authorized order identified by the backend.` }] }];
      for (let turn = 0; turn < 4; turn += 1) {
        const response = await provider.generate(contents, toolCalls.length === 0);
        const calls = response.functionCalls ?? [];
        if (calls.length === 0) {
          answer = response.text?.trim();
          break;
        }
        const candidateContent = response.candidates?.[0]?.content;
        if (candidateContent) contents.push(candidateContent);
        const responses = [];
        for (const call of calls) {
          if (toolCalls.length >= maxToolCalls || !toolNames.has(call.name)) throw new Error('Unsupported or excessive tool call');
          const args = emptyToolArgumentsSchema.safeParse(call.args ?? {});
          if (!args.success) throw new Error('Invalid tool arguments');
          const result = await executeTool(call.name, prisma, redis, orderId, actor, thresholds);
          facts[call.name] = result;
          toolCalls.push(call.name);
          modelToolCalls.push(call.name);
          responses.push({ functionResponse: { name: call.name, response: result } });
        }
        contents.push({ role: 'user', parts: responses });
      }
      if (!answer || toolCalls.length === 0) throw new Error('Provider returned no usable answer or tools');
    } catch (error) {
      providerFailure = error?.name === 'AbortError' || /timeout/i.test(error?.message ?? '') ? 'timeout' : 'provider_unavailable';
    }
  } else {
    providerFailure = 'api_key_missing';
  }

  for (const name of toolNames) {
    if (facts[name]) continue;
    facts[name] = await executeTool(name, prisma, redis, orderId, actor, thresholds);
    toolCalls.push(name);
  }

  const mode = providerFailure ? 'deterministic_fallback' : 'gemini_function_calling';
  if (providerFailure) answer = deterministicAnswer(facts);
  return {
    order_id: orderId,
    answer,
    mode,
    ...(providerFailure ? { fallback_reason: providerFailure } : {}),
    facts,
    tools_used: [...new Set(toolCalls)],
    model_tools_called: [...new Set(modelToolCalls)],
  };
}
