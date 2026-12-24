# Progress

Current phase: P4 implemented; human review pending. Stop before P5.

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
- Known limits: evaluation-created rider locations are not written to Redis; rider heartbeat and location are intentionally deferred to P5. `/docs` will be exposed in P11; `docs/openapi.yaml` records current endpoints as a starting point.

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
- Human verification: pending. No commit, push or deploy performed.
- Boundaries: restaurant acceptance remains explicit; P4 does not move an order to ACCEPTED or add a real payment provider.

Stop here for developer review before P5.
