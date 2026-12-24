# Tomato Live — Codex instructions

## Goal
Build the solo Tomato Live backend competition entry. Deadline: 27 December 2026, 23:59 IST. Backend only. Optimize for working mandatory requirements and explainability, not architectural sophistication.

Read docs/PROBLEM_STATEMENT.md, docs/DEVELOPMENT_PLAN.md, ARCHITECTURE.md and docs/PROGRESS.md before making changes. The official brief takes precedence over our proposed design. Ask about conflicting or ambiguous requirements rather than silently changing contracts.

## Stack
Node.js LTS, TypeScript, Express, PostgreSQL, Prisma, Redis, ioredis, BullMQ, JWT, Zod, SSE, Node crypto, Pino, OpenAPI/Swagger UI, Docker Compose, Vitest or Jest with Supertest. Choose one test runner. LLM provider to be decided in P9. No frontend, real payment gateway, Kafka, RabbitMQ, microservices, Kubernetes, vector DB or unnecessary frameworks. Use compatible stable dependencies and a lockfile; report versions.

## Workflow
- Implement only the phase explicitly requested. Inspect existing files first; do not overwrite unrelated work.
- Keep feature modules small: routes, controller, service and validation as needed. Prefer straightforward code and meaningful names.
- Before implementation, state scope and planned files. After implementation, report changed files, commands run, actual results, failures, remaining risks, and concepts the developer must understand.
- Add tests with each feature, including negative cases. Never claim tests passed unless actually run. Do not hide failures or weaken tests.
- Update PROGRESS.md and AI_USAGE.md truthfully; distinguish AI changes from human verification (pending until performed). Update architecture when decisions change.
- Stop after each phase for human review. Do not commit, push, deploy, submit, create paid resources or advance phases without explicit permission. Suggest a commit message.
- Never expose secrets or tokens in logs, source or Git history. Use .env.example placeholders; keep actual .env ignored. The evaluator webhook secret is deployment configuration, not hardcoded application logic.

## Correctness rules
- PostgreSQL is authoritative for orders, payments, offers, assignments and capacity. Redis is for latest GPS, heartbeat, Pub/Sub and BullMQ.
- All dispatch matching runs in a background worker, not in the HTTP handler. Do not sleep for 30 seconds in a worker; schedule a delayed expiry job.
- Queue delivery may repeat. Jobs must be idempotent. Address the DB-to-queue failure gap with a simple durable reconciliation or outbox mechanism before final submission.
- Offer acceptance must atomically validate ownership, unexpired offer, order eligibility and rider capacity; use database transactions and a consistent lock order. Enforce one assignment per order with a database constraint. Release capacity once on terminal transitions. Late acceptance must fail even if the expiry worker is delayed.
- Heartbeat expires at 60 seconds. GEO entries do not expire individually; filter stale riders. Keep dispatch candidate queries bounded and avoid unbounded history writes.
- Validate JWT roles and resource ownership. Use one error format. Eval actor endpoint is disabled unless explicitly enabled by env flag.
- Idempotency keys are scoped to customer; protect with DB uniqueness and reject conflicting payload reuse. Validate order transitions and payment before restaurant acceptance.
- Verify webhook HMAC against exact raw bytes and timestamp; use timing-safe comparison and unique event IDs. Reject forged/stale events; duplicate valid events must never repeat side effects. Validate order and amount.
- SSE must authorize order access, emit initial state and subsequent updates, and clean up disconnected clients. Redis Pub/Sub is not durable; reconnects fetch current state.
- AI tools are read-only, authorized and grounded in actual order data. Never fabricate status, location or ETA; return a clear error or factual fallback if provider fails. Do not pretend a deterministic fallback is LLM tool calling.
