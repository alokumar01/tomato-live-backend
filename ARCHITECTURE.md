# Architecture — initial proposal

One repository, modular Express API and separate BullMQ worker process. PostgreSQL and Redis via Docker Compose locally. No frontend. Deployment provider undecided; verify long-running worker, SSE support, Redis durability and uptime through 31 January.

```mermaid
flowchart TD
  C[Customer / Restaurant / Rider / Admin] --> A[Express API]
  A --> P[(PostgreSQL)]
  A --> R[(Redis GEO / heartbeat / PubSub)]
  A --> Q[BullMQ dispatch queue]
  Q --> W[Dispatch worker]
  W --> P
  W --> R
  W --> Q
  R --> S[SSE gateway]
  S --> C
  A --> L[AI support with read-only tools]
  L --> P
  L --> R
```

## Proposed data model (finalize P1)
User: role, identity, password hash where applicable. Restaurant: owner, coordinates. Rider: owner, capacity and active assignment count. Order: customer, restaurant, delivery coordinates, total, status, payment status, timestamps, optional assigned rider. Offer: order, rider, status, expiry timestamp. PaymentEvent: unique provider event ID. IdempotencyRecord or equivalent unique customer/key constraint with request fingerprint. Assignment uniqueness may be represented by a single order rider reference plus transactional guard. Add a small durable dispatch intent/reconciliation mechanism for DB/queue failures.

## Dispatch
READY commits in DB then schedules work; recover missing jobs through reconciliation. Worker searches Redis GEO in distance order, filters heartbeat and capacity, creates one pending offer per order and schedules expiry. Offer acceptance uses DB transaction with consistent row-lock order and atomic capacity checks. Expiry checks persisted deadline/status and retries next eligible rider. Repeated jobs and concurrent accept/expire must be safe. If no rider, retry with bounded backoff. No active worker sleeps waiting for offers.

## Proposed policies to confirm in P1/P3
Initial search radius 5 km configurable; cancellation allowed before pickup by authorized actors, with payment/refund behavior explicitly documented (no real refunds); ETA via Haversine distance, configurable road multiplier and speed, null when location unavailable. Money representation and API schemas must be decided and documented consistently. Pending offer does not equal assignment; capacity is enforced atomically at acceptance. Prefer a partial unique index for one pending offer per order where appropriate. Do not add route batching or surge until mandatory features pass.

## Realtime and payments
Redis Pub/Sub broadcasts updates to authorized SSE subscribers; initial snapshot and reconnect recover current state. Latest GPS only, no unbounded GPS history. Payment HMAC uses raw bytes, timestamp tolerance (proposed 300 seconds), timing-safe verification, unique event IDs and transactional payment update. Valid duplicate delivery is a no-op; stale/forged requests rejected.

## Trade-offs
Modular monolith reduces deployment complexity; PostgreSQL row locks favor correctness; Redis GEO is straight-line proximity not road routing; simple ETA is an estimate; Pub/Sub can lose events during disconnect; no production payment processing. This document is a proposal, not a claim of implemented features.
