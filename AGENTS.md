# Tomato Live — Codex instructions

## Goal
Build the solo Tomato Live backend competition entry. Deadline: 27 December 2026, 23:59 IST. Backend only. Optimize for mandatory requirements and explainability, not architectural sophistication.

## Language and stack
- JavaScript only, using ES modules and `.js` application files. Do not add TypeScript source, type annotations, a compiler, or compile-based workflows.
- Node.js LTS, Express, PostgreSQL, Prisma, Redis, ioredis, BullMQ, JWT, Zod, SSE, Node crypto, Pino, OpenAPI, Docker Compose, Vitest and Supertest.
- Use pnpm, compatible stable dependencies and a lockfile. LLM provider is decided in P9.
- No frontend, real payment gateway, Kafka, RabbitMQ, microservices, Kubernetes, vector DB or unnecessary frameworks.
- Keep the code simple, small and explainable. Do not add empty feature modules or generic abstractions.

## Workflow
- Implement only the phase explicitly requested. Inspect existing files and preserve working behavior.
- Before implementation, state scope and planned files. After implementation, report changed files, commands/results, failures, risks and concepts to understand.
- Add focused tests with features, including negative cases. Never claim tests passed unless they ran successfully.
- Update `docs/PROGRESS.md`, `docs/AI_USAGE.md`, architecture and `aalok/` learning notes truthfully. Human review remains pending until the user verifies the code.
- Stop after each requested phase. Do not commit, push, deploy, submit or create paid resources unless the user explicitly authorizes it. Suggest a commit message.
- Never expose secrets or tokens in logs, source or history. Keep `.env` ignored and use placeholders in `.env.example`.
- The local `aalok/` learning folder is private. Keep `/aalok/` ignored and never commit or push its contents. Check `git ls-files aalok/` and `git check-ignore` when handling learning notes. Do not rewrite history without explicit permission.

## Correctness rules
- PostgreSQL is authoritative for orders, payments, offers, assignments and capacity. Redis holds latest GPS, heartbeat, Pub/Sub and BullMQ data.
- Dispatch runs in a background worker. Use delayed expiry jobs, idempotent queue handling, and durable DB-to-queue reconciliation before final submission.
- Acceptance atomically validates owner, offer expiry, order eligibility and rider capacity. Use consistent locks, a unique assignment constraint, and release capacity once on terminal transitions. Reject late acceptance even when expiry workers are delayed.
- Rider heartbeat expires after 60 seconds. GEO entries do not individually expire; filter stale riders. Bound candidate queries and avoid unbounded location history.
- Validate JWT roles and resource ownership. Use one error format. Disable evaluator actors unless enabled by environment.
- Scope idempotency keys by customer and reject conflicting payload reuse. Validate order transitions and successful payment before restaurant acceptance.
- Verify webhook HMAC against exact raw bytes and timestamp using timing-safe comparison and unique event IDs. Reject forged or stale events; duplicates must not repeat side effects. Validate order and amount.
- SSE authorizes order access, sends an initial state and updates, and cleans up disconnected clients. Reconnects fetch current state because Pub/Sub is not durable.
- AI tools are read-only, authorized and grounded in actual order data. Never fabricate status, location or ETA or misrepresent a deterministic fallback as LLM tool calling.
