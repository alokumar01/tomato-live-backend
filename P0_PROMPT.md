# Tomato Live — P0 foundation record

P0 established a minimal JavaScript Node.js LTS + Express project using pnpm and ES modules. Runtime and test sources are `.js`; no TypeScript source, compiler or compilation workflow is used. The foundation includes Pino, Zod environment validation, Prisma/PostgreSQL and ioredis configuration, Docker Compose with persistent volumes and health checks, `.env.example`, `.gitignore`, separate `app.js` and `server.js`, consistent errors, `GET /health`, graceful shutdown, and a Supertest integration test.

P0 intentionally did not include business schemas, authentication, dispatch, payment, SSE, AI, frontend, paid services or deployment. It was verified with dependency installation, typecheck and build before the project was moved to the requested JavaScript-only workflow; Compose configuration and local health connectivity were also checked. P1/P2 work is recorded in `docs/PROGRESS.md`.
