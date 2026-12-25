# AI usage log

Initial planning: ChatGPT helped interpret the competition brief, propose stack, architecture, phased plan and Codex instructions. These are planning proposals, not verified implementation.

For each Codex session record date, phase, task/prompt summary, generated or changed files, tests actually run, issues and human review status. Never fabricate human verification or test results.

## 2026-12-24 — P0

- Task: create the JavaScript project foundation only, with strict JavaScript checking, Express health check, PostgreSQL/Prisma and Redis setup, Docker Compose, tests, and setup documentation.
- AI-generated/changed: package metadata and lockfile; Compose and environment examples; Prisma connection-only schema; `src/` startup, logging, health and error handling; one Supertest health test; README; P0 progress; and the P0 language in the development plan.
- Verification run: dependency installation completed; typecheck passed; build passed; 1 test passed; Compose config validation passed; both local containers became healthy; live `GET /health` returned HTTP 200 with PostgreSQL and Redis both healthy.
- Human verification: pending.

## 2026-12-24 — P1/P2

- Task: implement the minimum actor database schema and migration, password login/JWT authorization, gated evaluator actor endpoint, tests and learning documentation. No order or dispatch features.
- AI-generated/changed: JavaScript-only project scripts and env example; Prisma schema/migrations; `src/auth.js`, `src/errors.js`, auth middleware and auth/eval routes; demo seed script; tests; API/OpenAPI notes; README, architecture, plan, progress, AGENTS and `aalok/` handbook.
- Verification: both migrations applied on local Compose PostgreSQL; Prisma client generated; migration status clean; demo seeder ran; all 8 tests passed; Compose config and `node --check` passed; live health and demo login smoke checks succeeded. The first DB-backed test run used a placeholder database URL and failed; test setup was corrected to load `.env` before the successful run.
- Human verification: pending.

## 2026-12-24 — P3

- Task: implement order creation, read access, state transitions, payment gating, cancellation and customer-scoped idempotency; keep private learning notes ignored by Git.
- AI-generated/changed: order Prisma model and two migrations; `src/modules/orders/`; order integration tests; OpenAPI, architecture, README, plan, progress and this log; local `aalok/orders.md` and edits to private database/API/index notes; `.gitignore` and AGENTS privacy instruction.
- Verification: migrations deployed to local PostgreSQL without reset; Prisma client generated; full Vitest suite passed (24 tests); test assertions checked persisted rows for idempotency and concurrent transition outcomes. Learning files remain untracked and ignored.
- Human verification: pending.

## 2026-12-24 — P4

- Task: implement the mock payment webhook, signature and timestamp checks, event persistence, transactional payment update, mock sender, tests and docs.
- AI-generated/changed: PaymentEvent schema/migration; raw-body middleware and payment module; `scripts/mock-payment.js`; webhook tests; `.env.example`, validated config, API spec, architecture, README, plan, progress and private payment notes.
- Verification: additive `payment_events` migration applied, Prisma client generated, and migration status is clean. `pnpm test` passed all 36 tests. JavaScript syntax, OpenAPI YAML parse, Compose config and `git diff --check` passed. The mock-payment script completed a live local order/payment flow; response was HTTP 200 and order remained PLACED while payment became SUCCEEDED. An initial test used Buffer transmission that Supertest JSON-encoded; it was corrected to send the literal signed JSON string.
- Human verification: pending.

## 2026-12-24 — P5

- Task: add rider location updates, Redis GEO, 60 second heartbeat, online lookup, nearby online search, evaluator initialization, tests and beginner-oriented Redis documentation.
- AI-generated/changed: rider service/controller/schema/routes; evaluator Redis initialization and environment radius; Redis integration tests; OpenAPI, architecture, README, progress, plan and AI log; private Redis and related learning notes.
- Verification: `pnpm test` passed all 42 tests; six P5 tests used the local real Redis container and PostgreSQL. Frozen install, migration status, Prisma generation, JavaScript syntax, OpenAPI YAML, Compose config and `git diff --check` passed. No P5 database migration was needed.
- Human verification: pending.

## 2026-12-25 — P6/P7

- Task: add BullMQ dispatch and expiry worker, minimal offer persistence, exact rider offer endpoints, transactional capacity-safe acceptance, lifecycle release, reconciliation, tests, public docs and private learning notes.
- AI-generated/changed: BullMQ dependency/lockfile; dispatch queue, service, worker, worker entry point and environment config; offer controller/routes; order lifecycle integration; Prisma schema and three additive migrations; integration tests; README, OpenAPI, architecture, progress and this log; private `aalok/bullmq.md`, `aalok/dispatch.md`, `aalok/concurrency.md` and learning index; integration test serialization for shared PostgreSQL/Redis.
- Verification: frozen pnpm install passed after explicitly allowing BullMQ's optional `msgpackr-extract` build; schema validated; additive migrations applied without resetting data; migration status clean; Prisma client generated; full `pnpm test` passed 54 tests (12 dispatch tests); JavaScript syntax, OpenAPI YAML, Compose config, `git diff --check`, and private-folder ignore/untracked checks passed. An initial suite run exposed shared-resource parallelism in a Redis cardinality assertion and a foreign-key cleanup race; integration files now run serially and that assertion checks its own rider member. Human verification: pending.
- Human verification: pending.

## 2026-12-25 — P8

- Task: implement authenticated SSE order tracking, cross-process Redis Pub/Sub notifications, authoritative snapshots, ETA, cleanup, integration tests and public/private docs.
- AI-generated/changed: tracking snapshot/ETA/hub/controller/routes, Pub/Sub publisher, API lifecycle wiring, notifications in rider/order/payment routes, ETA/refresh environment settings, real streaming integration tests, README/OpenAPI/architecture/progress/plan and private `aalok/sse.md` plus related learning notes.
- Verification: frozen pnpm install; Prisma validation/migration status; JavaScript syntax checks; OpenAPI YAML parse; Compose validation; `git diff --check`; and private-folder checks passed. `pnpm test` passed all 62 tests (8 tracking tests) with local PostgreSQL and Redis. A standalone `pnpm start` returned HTTP 200 from `/health` and shut down on SIGINT. An initial run found the containers stopped, so Compose was started; test runs then exposed stream-reader timing and cleanup assumptions, which were corrected before passing. Human verification: pending.

## 2026-12-25 — P9

- Task: implement authenticated, read-only AI support for order status and delay questions using native Gemini function calling, deterministic delay labels, provider failure fallback, tests and learning documentation.
- AI-generated/changed: `@google/genai` dependency and lockfile; support schema, routes, controller, service and Gemini adapter; environment schema and `.env.example`; `test/support.test.js`; OpenAPI, README, architecture, progress and this log; private `aalok/ai-support.md` and updates to private learning index/API/orders/dispatch notes.
- Verification: frozen install passed after explicitly allowing protobufjs's small local version-check postinstall script in pnpm's build allowlist. Final `pnpm test` passed all 67 tests across 8 files. Real local end-to-end verification used PostgreSQL, Redis, Express, the BullMQ worker, the signed payment script and the actual Gemini provider. Both support requests returned HTTP 200 in Gemini function-calling mode; Gemini requested all three allowlisted tools. Ground truth was PICKED_UP, live location, ETA 4 minutes and `no_known_delay`; Gemini did not invent a delay. A different customer was denied with HTTP 403. Synthetic DB, Redis and queue data were cleaned. The real responses are in the P9 verification report in this session; secrets were not printed.
- Human verification: pending. No commit, push or deployment performed.
