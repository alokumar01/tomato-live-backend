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


## 2026-12-26 — P11

- Task: document the complete current API contract, serve interactive Swagger UI, prepare production Docker/Compose deployment shape, explain environment and hosting options, and remove unnecessary generated artifacts while keeping the project small.
- AI-generated/changed: Dockerfile, `.dockerignore`, Compose API/worker profile, Swagger UI route and documentation test, OpenAPI schemas/examples, package manifest/lock/workspace settings, `.env.example`, README, architecture, development plan, progress and this log; private `aalok/deployment.md` and its index. Removed ignored generated `dist/` output. No direct dependency was found unused; moved Prisma CLI to production dependencies because the release migration command runs in the production image.
- Verification: `pnpm test` passed 69 tests across 9 files when explicitly pointed at local Compose PostgreSQL and Redis. Python YAML parser loaded OpenAPI 3.0.3 with 14 paths. Docker image built successfully, including Prisma generation and production pruning; `prisma migrate deploy` inside the image reported 8 migrations and no pending migrations. Compose API and worker were recreated from that image; PostgreSQL and Redis were healthy, API health was healthy and worker was running. Live `/health` returned 200 with PostgreSQL/Redis `ok`; `/docs` redirected to `/docs/` and both `/docs/` and the YAML contract returned 200. Initial extra YAML validation via Node failed because `yaml` is not a project dependency; it was rerun successfully with the available Python YAML parser. The first full suite run inherited a non-loopback `DATABASE_URL` from the ignored `.env`, so all tests were run a second time with explicit local Compose URLs and passed. The direct `prisma migrate status` command also inherited `.env` and showed eight unapplied migrations on that configured database; no migration was applied there. The production-image migration command against local Compose reported no pending migrations.
- Human verification: pending. No public deployment, commit or push performed.


## 2026-12-26 — AWS deployment preparation

- Task: prepare the selected EC2/Compose/Caddy deployment, verify and migrate the authorized Prisma Postgres database, prevent integration tests from using a non-local database, and explain whether PM2 is needed. No EC2 deployment or feature work.
- AI-generated/changed: `compose.prod.yaml`, `Caddyfile`, `.env.prod.example`, `.env.test.example`, test setup safeguards, Prisma direct migration URL, Dockerfile build-time env, `.gitignore`, README, architecture, deployment guide, progress and this log; private deployment notes. Actual `.env` and `.env.test` remain ignored.
- Prisma verification: checked the direct Prisma Postgres endpoint read-only. Before migration it had zero public user tables/columns and all 8 repository migrations pending. Reviewed SQL for destructive statements; none were present. After explicit authorization, `pnpm exec prisma migrate deploy` successfully applied all 8. Follow-up status was up to date; read-only metadata check found 6 expected application tables, 8 foreign keys, 7 primary keys, 54 check constraints and both partial unique offer indexes. No application records were inserted or transferred by the migration.
- Test protection: created a dedicated local `tomato_live_test` database and Redis DB 1 configuration. All 8 migrations were applied locally; `pnpm test` passed all 69 tests. A negative check confirmed an unsafe non-loopback database URL is refused before tests run. This addresses the previous P11 run which inherited `.env`; test hooks completed in that run, and future test runs now always load guarded `.env.test`.
- Production Compose config validation passed using a temporary placeholder `.env.prod`; the final production image built successfully; Caddyfile validation passed without starting Caddy or requesting certificates. OpenAPI YAML parsed (3.0.3, 14 paths); frozen install, Prisma validation, JS syntax, `git diff --check`, and ignored/private-file checks passed. The placeholder `.env.prod` was removed afterward. No production API/worker was started.
- Human review pending. No EC2 resources, DNS, TLS certificates, public deployment, commit, or push performed. PM2 is not installed or needed because Docker Compose restarts the separate API and worker containers.

## 2026-12-26 — Final repository audit

- Task: remove private planning and learning files from the future public tree without deleting local copies; audit Docker context, secrets, documentation and final checks. No business logic was changed.
- AI-generated/changed: `.gitignore`, `.dockerignore`, README feature/limitations disclosure, OpenAPI response descriptions, and this audit log. `AGENTS.md`, `P0_PROMPT.md`, `docs/DEVELOPMENT_PLAN.md`, and `docs/PROGRESS.md` were removed from the index only; local files remain. `aalok/` remains ignored and has no tracked files.
- Verification: all 69 integration tests passed using guarded `.env.test` and local PostgreSQL/Redis. Production image built and an in-image check confirmed required source, OpenAPI, and all eight migrations are present while private planning/environment/test files are absent. Production Compose validated with placeholders and did not print resolved secrets. Caddy validated without requesting certificates. `@apidevtools/swagger-cli validate docs/openapi.yaml` passed after quoting four comma-containing inline response descriptions. JavaScript syntax and `git diff --check` passed.
- Secret scan: checked Git-visible files, index, and 171 blobs reachable from local/remote refs for private-key markers, AWS access keys/secrets, Gemini key patterns, GitHub tokens, credentialed non-local database URLs and non-placeholder JWT secrets; no matches. No sensitive environment/key filenames were found in reachable history. The four private planning files were present on `origin/main`, so they remain visible in the current published branch and earlier history until the user commits and pushes their removal. No history rewrite, commit or push was performed.
- Human review pending. AWS resources and deployment remain pending.

## 2026-12-26 — P13 final submission audit

- Task: audit repository visibility, tracked/private files, documentation, local containers and public production behavior. No feature or business logic changes.
- AI-assisted changes: corrected the live deployment status and public URLs in `README.md`; updated the deployment guide introduction to describe the running topology. Local private progress and learning notes were updated without adding them to Git.
- Follow-up: added an unauthenticated `GET /` project-information response, a focused Supertest integration test, the OpenAPI path, and README usage text. No dependencies or existing API routes changed. Verification: `pnpm exec vitest run test/root.test.js` passed (1 test); `node --check` passed for the app and test; OpenAPI YAML parsed and its root 200 response was present; `git diff --check` passed. The newly added root endpoint has not been deployed or checked on the public API. Human verification: pending.
- Repository checks: GitHub API reported the repository public, created 2026-12-24, and local main matched `origin/main` before these documentation edits. The current index has no `aalok/`, `AGENTS.md`, `P0_PROMPT.md`, `docs/DEVELOPMENT_PLAN.md`, `docs/PROGRESS.md`, real `.env` files, or generated build/test artifacts. All four private planning files remain in earlier public Git history. `gitleaks` was unavailable; a local pattern scan found no confirmed credential in Git history. It identified the ignored local `.env` database URL and safe example/local defaults; no values were printed. This scan is not a substitute for a dedicated secret-scanner review.
- Production checks used only public HTTPS and synthetic evaluator actors. Health, Swagger UI and OpenAPI returned 200; evaluator actor shape matched exactly. Valid signed payment, restaurant acceptance and READY succeeded. SSE reported an assigned rider offline after 62 seconds without pings. A fresh ping restored online status; dispatch excluded the stale rider. An offer rejected acceptance after 32 seconds with 409 and was reassigned to a different online rider. Both support questions returned HTTP 200 in `gemini_function_calling` mode. “Where is my order?” called `get_order_status` and `get_tracking_info`; “Why is my order late?” called those and `classify_delay`. Answers matched READY/no-assigned-rider/pending-offer facts and made no unsupported delay claim.
- Local checks: Docker context was `default`, with the four project Compose containers running locally. No container was stopped and no volumes or local learning files were removed. `git diff --check` passed. The automated test suite was not run against production or rerun locally for this audit.
- Human verification: pending. No commit, push, history rewrite, production cleanup, infrastructure change or redeployment performed.

## 2026-12-26 — P13 Docker permissions and Swagger regression

- Task: investigate the public OpenAPI HTTP 500 and reported startup EACCES, make image permissions independent of EC2 file modes, and verify locally without touching production.
- Evidence: the public `/docs/openapi.yaml` returned HTTP 500 with the Express generic error response; `/` and `/health` returned 200. The application route uses `sendFile` with the resolved `/app/docs/openapi.yaml` path. The file is present in the source tree and Docker build context; YAML parses as OpenAPI 3.0.3. Dockerfile uses a non-root `node` runtime. A minimal Docker build reproduced `COPY . .` preserving mode 0600 and the node user failing to read the file; applying `chmod -R a+rX` made it readable. Production container logs and file metadata were unavailable, so the specific filesystem error for the production YAML 500 could not be distinguished from missing-file by direct container evidence. The given EACCES on `/app/src/app.js` is consistent with restrictive copied file modes.
- Change: Dockerfile now uses `COPY --chown=node:node . .` and normalizes read/traverse permissions for the complete final app tree after install, Prisma generation, and production pruning. Runtime remains `USER node`; no 777 or new dependency. `.dockerignore`, Compose secrets, API routes, database logic, and evaluator/payment settings were not changed.
- Verification: guarded local `pnpm test` passed 70 tests across 10 files using `.env.test` and local test PostgreSQL/Redis. Production image build passed. A local API and worker started from the image as UID 1000 (`node`) against local test services. Root, health, Swagger redirect/UI, Swagger initializer and OpenAPI routes returned expected statuses; served YAML matched the source, parsed with 15 paths, and retained bearer authorization. Required files were readable and real env/private learning files were absent from the image. No Prisma Cloud or production test cleanup was used.
- Human verification pending. Public production still returned HTTP 500 for `/docs/openapi.yaml` because no production deploy was performed. No commit, push, production data change, volume removal, or redeploy.
