# Architecture

Tomato Live is one JavaScript repository with an Express API process and a separately runnable BullMQ worker. PostgreSQL is authoritative for actors, orders, payment events, delivery offers, rider assignments and capacity. Redis stores rider GEO/heartbeat data and BullMQ jobs.

```mermaid
flowchart LR
  Restaurant[Restaurant API request] --> API[Express API]
  API -->|commit READY| PG[(PostgreSQL)]
  API -->|enqueue dispatch| Q[(Redis / BullMQ)]
  Worker[Dispatch worker] --> Q
  Worker -->|read order, offers, capacity| PG
  Worker -->|nearby online riders| Geo[(Redis GEO + heartbeat)]
  Worker -->|persist offer and reserve slot| PG
  Rider[Rider offer API] --> API
  API -->|lock and accept atomically| PG
  Worker -->|delayed expiry jobs| Q
  Rider -->|location write| Geo
  API -->|publish tracking notification| PubSub[(Redis Pub/Sub)]
  PG --> API
  Geo --> API
  PubSub -->|one subscriber per API process| API
  API -->|SSE snapshot stream| Customer[Authorized customer]
```

## Production deployment

```mermaid
flowchart LR
  Internet[HTTPS clients] --> Caddy[Caddy on EC2 :80/:443]
  Caddy --> API[Express API container :3000]
  API -->|pooled PostgreSQL| PPG[(Prisma Postgres Cloud)]
  API --> Redis[(Private Redis container)]
  Worker[BullMQ worker container] -->|pooled PostgreSQL| PPG
  Worker --> Redis
  Caddy --- Volumes[(Caddy certificate/config volumes)]
  Redis --- RVol[(Redis AOF volume)]
```

Docker Compose restarts API, worker, Redis and Caddy. Only Caddy publishes host ports; PostgreSQL is external and Redis/API ports stay inside the Compose network. Prisma CLI uses `DIRECT_URL` for migrations while application traffic uses pooled `DATABASE_URL`.

## Data model

`User` has a role; `Restaurant` and `Rider` profiles reuse the user ID. `Order` stores status, payment status, restaurant/customer, optional assigned rider and lifecycle timestamps. `Rider.capacity` and `Rider.activeAssignments` are PostgreSQL values. `DeliveryOffer` records one rider's offer, its status and its deadline. Partial unique indexes enforce at most one `PENDING` and one `ACCEPTED` offer per order. An accepted offer is the assignment record; the order's `assignedRiderId` remains the current assigned-rider reference.

## P1/P2 authentication

`POST /api/auth/login` validates an email/password, compares bcrypt, then returns an HS256 JWT. Middleware checks signature, expiry, role and resource ownership. The evaluator actor route is disabled unless `ENABLE_EVAL_ENDPOINTS=true`.

## P3/P4 order and payment

Order creation requires a customer JWT and `Idempotency-Key`. PostgreSQL's unique `(customerId, idempotencyKey)` index is the concurrency guard; an identical replay returns the existing order and a conflicting payload returns 409. Restaurant acceptance requires `paymentStatus = SUCCEEDED`. The payment webhook checks HMAC over exact raw bytes, timestamp and event ID, then records the payment event and changes payment state in one transaction.

## P5 locations

Rider pings update one GEO member and a 60-second heartbeat in Redis. Nearby search is ascending by distance and filters out heartbeat-expired riders. Rider capacity is never read from Redis.

## P6/P7 dispatch and assignment

The restaurant's READY request commits in PostgreSQL first. The API then enqueues `dispatch-order` and returns without searching riders. If enqueueing fails, the worker's bounded periodic reconciliation finds READY, unassigned orders without a live pending offer and republishes them. BullMQ uses five attempts with exponential backoff and bounded job retention. Worker concurrency is configurable; PostgreSQL locks make multiple workers safe.

The worker loads the restaurant location, searches online riders within `RIDER_SEARCH_RADIUS_KM` (default 5 km, at most 100 results), then checks each candidate against PostgreSQL capacity. Pending, unexpired offers reserve slots. It creates one offer that expires 30 seconds later and adds a delayed `expire-offer` job. Riders not already offered are tried first after expiry; earlier riders enter the candidate set again after a 60-second cooldown. If no rider is eligible, PostgreSQL stores a retry deadline with exponential delays from 30 seconds up to five minutes. Reconciliation respects that deadline, so it does not bypass the backoff with a rapid retry loop.

Offer acceptance checks Redis online status before opening a database transaction. Redis is a freshness hint and may change immediately after the check. The transaction locks rows in a consistent order: order, then rider. It rechecks offer ownership/status/deadline, order READY/payment/assignment, and current capacity, then assigns the rider and accepts the offer. A repeated successful accept returns the existing assignment without incrementing capacity. PostgreSQL's partial indexes add protection against duplicate offers.

Capacity is `activeAssignments + count(unexpired pending offers) <= capacity`. Assignment acceptance does not add a second reservation: the pending reservation becomes one active assignment in the same transaction. A rider row lock serializes competing orders for that rider. Order locks serialize competing offers/acceptances/cancellation for one order. Delivery and eligible cancellation lock the order before the rider and decrement active assignments once.

Late acceptance queries PostgreSQL `clock_timestamp()` after locks and compares it to persisted `expiresAt`. The offer is marked expired and HTTP 409 is returned even if the delayed BullMQ job has not run. Expiry workers follow the same order-then-rider lock order, recheck state and deadline, and are idempotent.

The database-to-queue recovery is deliberately periodic rather than a separate event bus/outbox table. It recovers missed enqueue calls after worker restart, but is not an immediate notification guarantee. Reconciliation batches are capped at 100 orders and 100 offers each pass.

## P8 live tracking and ETA

`GET /api/orders/:id/track` requires a bearer JWT and allows only the customer on that order or an admin. Authentication and ownership checks finish before SSE headers are sent. Each API process has one dedicated Redis subscriber on `tracking:updates` and an in-memory set of active streams. Rider location, assignment, order status and payment handlers publish small best-effort notifications after their authoritative writes succeed. A process refreshes only streams matching the notified order or rider, then rereads order/payment state from PostgreSQL and location/heartbeat from Redis.

Every stream receives an initial snapshot. One process-wide 15-second timer sends keepalive comments and refreshes active snapshots to cover missed Pub/Sub messages and heartbeat expiration. Redis Pub/Sub has no replay; reconnecting clients receive current state. Disconnected streams are removed, and delivered/cancelled orders send a final `order.terminal` snapshot without coordinates and close.

Snapshot location states distinguish `live`, `offline`, `unassigned`, `unavailable` (Redis read failed) and `terminal`. ETA is a deterministic Haversine estimate using 25 km/h average speed and a 1.3 road-distance multiplier by default. READY estimates rider-to-restaurant plus restaurant-to-customer; PICKED_UP estimates rider-to-customer. The value is a heuristic and does not model traffic, actual road networks, speed variation or multiple active deliveries. `ETA_AVERAGE_SPEED_KMH`, `ETA_ROAD_DISTANCE_MULTIPLIER` and `TRACKING_REFRESH_INTERVAL_MS` are configurable.

## Operational commands

- `pnpm dev` — API with Node watcher
- `pnpm worker` — dispatch worker
- `pnpm dev:worker` — worker with Node watcher
- `pnpm test` — integration suite against configured PostgreSQL and Redis

## P9 order support

`POST /api/support/ask` validates a customer or admin JWT, verifies order ownership, and then runs a bounded Gemini function-calling loop. The three allowlisted read functions are `get_order_status`, `get_tracking_info`, and `classify_delay`. They receive no model-controlled order ID or SQL; the backend binds every execution to the already-authorized request order. PostgreSQL supplies lifecycle and delivery-offer records; the P8 tracking snapshot combines PostgreSQL with Redis location and heartbeat data. The answer includes those facts separately so clients can inspect the source values.

The provider has a 15-second default request timeout and at most three executed tool calls. Missing credentials, timeout, provider errors, invalid calls or unusable output produce an explicitly labeled deterministic fallback. Delay thresholds default to 20 minutes for ACCEPTED preparation, 10 minutes for READY with no rider, and 45 minutes after pickup. They are operational heuristics, not promises or verified causal explanations. Gemini is instructed to treat user content as untrusted and to avoid claims unsupported by tools; tools are read-only and no direct model-to-database access exists. This structured lookup does not need retrieval augmentation or a vector store.

This phase does not implement mobile notifications, refunds, route batching, or a deployment topology.

## P11 API docs and deployment shape

`docs/openapi.yaml` is the one API contract source. `swagger-ui-express` serves its default UI from `/docs/`; the UI loads the YAML from `/docs/openapi.yaml`. `/docs` redirects to `/docs/` so Swagger UI's relative CSS and JavaScript URLs resolve correctly. No OpenAPI code generator or YAML runtime parser is needed.

The Dockerfile targets Node 24 LTS and pins pnpm 12.28.0. It generates Prisma Client, then prunes test-only dependencies. Prisma CLI remains a production dependency because deployments use it for `prisma migrate deploy`. The resulting image is shared: `node src/server.js` runs the API and `node src/worker.js` runs BullMQ separately.

The local `docker-compose.yml` keeps PostgreSQL and Redis on a private container network and binds their host ports to loopback. The separate `compose.prod.yaml` omits PostgreSQL, keeps Redis private with AOF persistence and `noeviction`, and puts Caddy in front of the API. The Caddy reverse proxy uses low-latency flushing for SSE. `GET /health` reports PostgreSQL and Redis availability; it does not verify Gemini or prove that the worker is consuming jobs.

`DATABASE_URL` is the Prisma Postgres pooled endpoint for API and worker queries. `DIRECT_URL` is the matching direct connection used by Prisma CLI migrations. The evaluator actor route must be enabled for competition evaluation because it is unauthenticated by design. Redis AOF and Docker volumes do not replace database backup/recovery planning.
