# Architecture

Tomato Live is a single JavaScript Express service. PostgreSQL is the source of truth for durable records. Redis is available for later GPS, heartbeat, Pub/Sub and BullMQ work. Local services run through Docker Compose.

```mermaid
flowchart TD
  A[Express API] --> P[(PostgreSQL)]
  A --> R[(Redis)]
  A --> J[JWT auth]
  A -. later .-> Q[BullMQ dispatch worker]
  A -. later .-> S[SSE tracking]
  A -. later .-> L[Read-only AI support]
```

## Implemented P1 data model

`User` stores email, optional password hash, role and timestamps. `Restaurant` and `Rider` are one-to-one profiles whose primary key is also a foreign key to `User.id`. The profile ID therefore equals the user's actor ID, JWT subject and the ID returned by the evaluator endpoint. Customers and admins need no separate profile in this phase.

Roles are `CUSTOMER`, `RESTAURANT`, `RIDER` and `ADMIN`. Rider capacity and active assignment count are persisted. Database constraints enforce positive capacity, nonnegative active assignments, active assignments not exceeding capacity, and valid restaurant coordinates. GPS and heartbeat are not persisted in this schema; the later location phase will use Redis.

## Implemented P2 request flow

`POST /api/auth/login` validates the body, finds the unique email, compares the password with bcrypt, and signs an HS256 JWT. Middleware verifies the signature and expiry, then checks role and ownership where used. The evaluator endpoint is a deliberate exception: when enabled by `ENABLE_EVAL_ENDPOINTS`, it can create actors without a bearer token. It creates rows in one PostgreSQL transaction and returns tokens without logging them.

## Implemented P3 order flow

`POST /api/orders` requires a customer JWT and an `Idempotency-Key`. PostgreSQL stores the order, exact two-decimal `Decimal` total, separate order/payment states, lifecycle timestamps and a SHA-256 fingerprint of normalized fields. A unique `(customerId, idempotencyKey)` index scopes keys to customers. Concurrent creates race on that index; the loser loads the winning row and returns it only when fingerprints match.

Order status updates use `updateMany` with the expected current status in the `WHERE` clause. The database changes one row at most; a zero count means another request won or the state no longer matches. Restaurant acceptance also filters for `paymentStatus = SUCCEEDED`. This phase stores READY and its timestamp but does not enqueue dispatch. Payment can only be marked successful by the P4 webhook; tests set that field directly as a fixture.

Cancellation is allowed to the owning customer, responsible restaurant or admin while status is PLACED, ACCEPTED or READY. It is not a refund. Later dispatch must cancel pending offers and release capacity when applicable.

## Implemented P4 payment webhook

Express mounts a 16 KiB `express.raw` parser on `/api/payments/webhook` before the general JSON parser. The controller verifies `X-Signature: t=<unix seconds>,v1=<hex>` over the exact `t + '.' + raw bytes`, rejects timestamps outside 300 seconds, and only then parses and validates the event. No JWT is used on this provider callback.

`PaymentEvent.providerEventId` is unique. In one Prisma transaction, the service records the event and conditionally changes a non-cancelled PENDING order to SUCCEEDED. A matching duplicate is acknowledged with 200; conflicting reuse returns 409. A separate new event for an already-paid order is recorded with `already_paid: true` but does not update the order again. Restaurant acceptance remains a separate order request. Cancelled orders return 409 and the event is not stored; the mock has no refund or reconciliation operation, so such a captured payment needs manual resolution.

## Implemented P5 rider location

`POST /api/riders/:id/location` requires a RIDER token whose actor ID matches the URL. One Redis GEO set, `riders:locations`, stores each rider ID as one member at longitude/latitude. A Redis transaction also writes `rider:<id>:last-seen` and refreshes `rider:<id>:heartbeat` with a 60 second expiry. GPS pings do not create PostgreSQL history.

`findNearbyOnlineRiders` runs an ascending `GEOSEARCH` within the configured radius (5 km by default), then pipelines heartbeat and last-seen checks for all spatial candidates. It does not apply a small candidate count before filtering offline riders. Expired riders remain in the GEO set, so every nearby result must pass the heartbeat check. `getRiderLocation` returns null coordinates while offline but retains the last-seen timestamp.

Evaluator-created riders are initialized at the supplied `near` coordinates and become online for 60 seconds. If Redis initialization fails, the request returns 503 instead of reporting successful readiness; PostgreSQL actors already committed before the Redis call remain persisted and are not online. The evaluator can retry by creating new actors. Dispatch has not been implemented.

## Later design proposals

Dispatch, SSE and AI remain future phases. Dispatch must run in a worker, not in an HTTP request. PostgreSQL owns orders, payments, offers, assignment and capacity. Redis holds latest rider location and heartbeat. Any DB-to-queue gap needs durable reconciliation before final submission. These remain design requirements for later phases, not current behavior.
