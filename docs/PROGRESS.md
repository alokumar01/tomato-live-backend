# Progress

Current phase: P9 implemented; human review pending. Stop before P10.

## P0 — Foundation (2026-12-24)

- Implemented JavaScript Express setup, validated environment, PostgreSQL/Prisma and Redis clients, Compose health checks, `/health`, logging, error handling, shutdown and one integration test.
- Verified: install, typecheck/build at the time, 1 test, Compose config, healthy local containers and live HTTP health check.
- Commit: `99013f8 chore: initialize backend project and infrastructure`; pushed to `origin/main` after the user supplied the commit/push instructions.
- Human verification: pending.

## P1/P2 — Database foundation and authentication (2026-12-24)

- Added `User`, `Restaurant` and `Rider` Prisma models, role enum, two migrations, role/email indexes, foreign keys and database check constraints. Profile IDs equal user IDs.
- Added bcrypt login, JWT signing/verification, role and ownership middleware, gated evaluator actor creation, strict Zod request validation and demo account seeding.
- Added 7 authentication/evaluation tests. Verification: both migrations applied; Prisma client generated; migration status clean; demo seeder created four local actors; `pnpm test` passed (8 total tests); `node --check` passed for the server and app; Compose config passed; live `/health` and demo login returned success.
- Human verification: pending.
- Known limits at P1/P2: evaluator rider locations and heartbeat were not initialized until P5. `/docs` will be exposed in P11; `docs/openapi.yaml` is the incremental contract source.

P1/P2 are the accepted baseline for P3; their verification notes above remain unchanged.

## P3 — Order management (2026-12-24)

- Added the `Order` model with decimal total, separate status/payment status, lifecycle timestamps, customer scoped idempotency, fingerprint, relationships, useful indexes and database checks. Applied two additive migrations without resetting existing data.
- Added customer-only creation, authorized reads, payment-gated restaurant acceptance, restaurant READY, assigned-rider pickup/delivery and pre-pickup cancellation. All state updates use conditional `updateMany` with the expected current status.
- Request shape: `restaurant_id`, `total`, `delivery_lat`, `delivery_lng`; requires `Idempotency-Key`. First create returns 201 and equivalent replay returns 200 with the current order representation. Conflicting replay returns 409.
- Cancellation: customer, responsible restaurant or admin may cancel PLACED/ACCEPTED/READY. No real refund is issued. Later dispatch must cancel outstanding offers and release capacity.
- Verification: Prisma migrations applied; client generated; full suite passed (24 tests, including P0-P2 regressions); concurrency tests verified one order row and one winning status update. Lifecycle tests cover payment fixture acceptance through assigned-rider delivery.
- Learning folder check: `git ls-files aalok/` was empty; `/aalok/` is now ignored and `git check-ignore -v aalok/README.md` confirmed the rule. No learning files were previously tracked or pushed.
- Human verification: pending.
- Boundaries: payment success is set directly only in tests; P4 owns the real webhook. READY does not publish a queue job yet. No Redis GEO, BullMQ, SSE or AI behavior was added.

P3 was approved as the baseline for P4.

## P4 — Secure payment webhook (2026-12-24)

- Added unique `PaymentEvent` rows and applied migration `20261224164758_payment_events` without resetting existing data.
- Added raw-body HMAC-SHA256 verification with timing-safe comparison, exact signature format, 300 second past/future tolerance, a 16 KiB route body limit, and Zod validation after signature verification.
- Event insert and conditional payment status update run in one transaction. Same ID and payload returns 200 duplicate acknowledgement; conflicting reuse returns 409. A distinct event for an already-paid order is recorded without another order update. Cancelled orders return 409 and remain cancelled; no event row is recorded and no refund is possible in this mock.
- Added `scripts/mock-payment.js` and 12 webhook tests. Initial test attempt found Supertest encoded a Buffer as a JSON object; tests now send the literal signed JSON string. `pnpm test` passed all 36 tests; frozen install, Prisma generate/status, JavaScript syntax checks, OpenAPI YAML parse, Compose config and `git diff --check` passed. A live local create-and-pay smoke flow returned HTTP 200 and left the order PLACED with payment SUCCEEDED.
- Human verification: pending. Commit `b21b1a1 feat: add secure payment webhook` was pushed to `origin/main` after explicit user authorization; no deployment was performed.
- Boundaries: restaurant acceptance remains explicit; P4 does not move an order to ACCEPTED or add a real payment provider.

P4 was approved as the baseline for P5.

## P5 — Rider locations and heartbeat (2026-12-24)

- Added authenticated `POST /api/riders/:id/location`, strict Redis-compatible coordinate validation, latest-location GEO writes, a 60 second heartbeat, persistent last-seen timestamp, location lookup, online check and nearby online rider search.
- Redis keys: `riders:locations`; `rider:<id>:heartbeat` with EX 60; and `rider:<id>:last-seen` containing server Unix milliseconds. Nearby queries use ascending GEOSEARCH results and batch heartbeat checks without applying a candidate count before offline filtering.
- Evaluator-created riders initialize at `near.lat`/`near.lng`. A Redis write failure returns 503; actor rows already committed in PostgreSQL remain, but the API does not claim they are online.
- Added six real-Redis tests, including TTL refresh/expiration, online recovery, duplicate GEO member update, distance ordering, auth, validation and evaluator initialization.
- Verification: `pnpm test` passed all 42 tests, including six real-Redis tests; frozen install, Redis/PostgreSQL-backed migrations status, Prisma generation, JavaScript syntax checks, OpenAPI YAML parse, Compose config and `git diff --check` passed. No database schema migration was required.
- Human verification: pending. No commit, push or deploy performed.
- Boundaries: no Redis GEO capacity/assignment logic, BullMQ, dispatch worker, SSE or AI support.

## P6/P7 — BullMQ dispatch and rider assignment (2026-12-25)

- Added BullMQ 5.58.5 with a shared dispatch queue, separate worker entry point, configurable concurrency, bounded retries/backoff and retained job limits. READY commits before enqueue; worker reconciliation scans bounded batches of READY orders and expired offers to recover missed queue publication. Persisted retry deadlines back off no-rider matching from 30 seconds to five minutes, even when reconciliation runs every five seconds.
- Added `DeliveryOffer` and additive migrations with rider/order foreign keys, lookup indexes, and PostgreSQL partial unique indexes for one pending and one accepted offer per order.
- Worker matching uses the existing Redis GEO/heartbeat search (5 km default, ascending distance, bounded to 100 candidates) and checks active assignments plus live offers in PostgreSQL. Offers persist a 30-second deadline and use delayed BullMQ expiry jobs. Untried riders are preferred; previously offered riders get a 60-second cooldown.
- Added the exact rider offers endpoint and accept endpoint. Acceptance checks online freshness in Redis, then locks PostgreSQL order followed by rider, checks database time and all eligibility/capacity facts, assigns and accepts atomically. Duplicate successful acceptance is idempotent. Cancellation and delivery release active capacity in the same lock order.
- Added 12 dispatch tests for worker-driven READY dispatch, evaluator response shape, ownership, concurrent dispatch/accept, capacity competition, expiry before worker execution, next rider/no nearby rider and retry deadline, cancellation, delivery, reconciliation recovery and accept/expiry/cancellation races. The full suite passed 54 tests after serializing integration test files that share PostgreSQL and Redis.
- Final verification: `pnpm install --frozen-lockfile`, Prisma schema validation, migration deployment/status, client generation, `pnpm test` (54 passed), JavaScript syntax checks, OpenAPI YAML parsing, Docker Compose config, `git diff --check`, and private-folder ignore/untracked checks passed. Integration tests used local PostgreSQL, Redis and BullMQ.
- Human verification: pending. No commit, push or deployment performed.
- Known limitation: reconciliation is a bounded periodic scan, not a transactional outbox. It recovers queue gaps when the worker is running again, with up to the configured interval plus batch delay. No worker/API process supervisor is included.

## P8 — SSE live tracking and ETA (2026-12-25)

- Added authenticated `GET /api/orders/:id/track`. The customer owner or an admin may subscribe; authorization finishes before SSE headers are flushed. Streams receive tracking snapshots and named location, assignment, order, payment and terminal events.
- Added one dedicated Redis Pub/Sub subscriber per API process on `tracking:updates` and one process-wide active-stream set/timer. Successful rider location, assignment, order and payment writes publish best-effort notifications. Relevant streams reload authoritative PostgreSQL order/payment data and Redis location/heartbeat. Fifteen-second refresh and keepalive recover missed Pub/Sub messages and reflect rider heartbeat expiry.
- Added reusable snapshot and Haversine ETA functions. ETA defaults are 25 km/h average speed and a 1.3 road-distance multiplier. READY estimates rider-to-restaurant plus restaurant-to-customer; PICKED_UP estimates rider-to-customer. Offline, missing, unavailable and unassigned data produce explicit statuses and nullable coordinates/ETA. Delivered sends ETA zero without coordinates; cancellation sends null ETA without coordinates. Terminal streams close.
- Added eight real PostgreSQL/Redis SSE tests, including two independent API hubs, authorization, assignment/location/status/payment notifications, unrelated-rider filtering, reconnection, heartbeat expiry, terminal closure, graceful hub shutdown, Redis-unavailable handling and ETA calculations.
- Updated README manual lifecycle steps, OpenAPI, architecture and private SSE learning notes.
- Verification: frozen pnpm install, Prisma validation and migration status passed; all JavaScript files passed `node --check`; OpenAPI YAML parsing, Compose config, `git diff --check`, and private-folder ignore/untracked checks passed. Full `pnpm test` passed 62 tests across 7 files, including eight tracking tests. A standalone `pnpm start` smoke check connected the tracking subscriber, returned HTTP 200 from `/health`, and shut down on SIGINT.
- Human verification: pending. No commit, push or deployment performed.

## P9 — Grounded AI order support (2026-12-25)

- Added authenticated `POST /api/support/ask` for an order-owning customer or admin. Authorization completes before any Gemini request or order-specific tool reads. Requests and empty tool arguments are validated with Zod.
- Added Google `@google/genai` 3.12.0 using Gemini 3.5 Flash-Lite by default, native function declarations, a 15 second timeout and a bounded loop. The three tools read order/payment lifecycle, P8 live tracking/ETA, and deterministic delay classification. No model-provided order ID or SQL is accepted.
- Delay thresholds default to 20 minutes for restaurant preparation after ACCEPTED, 10 minutes for READY without an assigned rider, and 45 minutes after pickup. Payment pending, outstanding/expired offers and offline rider are separately identified when facts support them. These are configurable operational labels, not promised ETAs or causal claims.
- Missing key, provider failure, timeout, invalid tool call and unusable model output use an explicitly labeled deterministic fallback. A live Gemini smoke test with a synthetic local order returned HTTP 200, `gemini_function_calling`, all three allowlisted tool names, and a non-empty answer. The fixture was deleted after the request; the key and answer were not printed.
- Added real PostgreSQL-backed integration coverage with a mocked provider for tool-call flow, ownership-before-provider behavior, missing credentials, invalid arguments and provider timeout. Final `pnpm test` passed all 67 tests across 8 files.
- Additional checks passed: frozen pnpm install, all JavaScript `node --check`, Prisma schema validation, Docker Compose config validation, OpenAPI YAML parse, and `git diff --check`. `protobufjs` was added to pnpm's build allowlist because its dependency postinstall performs a local version-scheme check; no network or generated code is involved.
- Real local end-to-end verification used healthy PostgreSQL/Redis, the Express API with evaluator actors enabled, the running BullMQ worker, the signed mock payment script, and the configured Gemini provider. The order went through payment, ACCEPTED, READY, rider offer/acceptance, live rider location, and PICKED_UP. Both real HTTP support requests returned 200 in `gemini_function_calling` mode and Gemini actually requested all three tools. Ground truth was `PICKED_UP`, live location, ETA 4 minutes, and `no_known_delay`. Gemini answered that the order was on the way and not operationally delayed; it did not invent a delay. A different customer received 403. Synthetic PostgreSQL records, rider Redis keys, and BullMQ jobs were cleaned successfully. One setup retry fixed a missing idempotency header, and another fixed the local pnpm payment-script argument form; no application-code failure remained.
- Updated OpenAPI, README, architecture, `.env.example`, this progress log, AI usage log and private learning notes. No schema migration was required.
- Human verification: pending. No commit, push or deployment performed.
