# Tomato Live backend

The P0 foundation is a small JavaScript Express API. It validates configuration at startup, checks PostgreSQL and Redis at `/health`, and closes its connections during shutdown. Business endpoints are not implemented yet.

## Requirements

- Node.js 22 or newer (Node.js 24 LTS recommended)
- pnpm 10 or newer
- Docker Compose

## Local setup

```sh
pnpm install
cp .env.example .env
docker compose up -d
pnpm run db:generate
pnpm run dev
```

The API listens on `http://localhost:3000` by default. `GET /health` returns HTTP 200 and `{ "status": "ok", "checks": { "postgres": "ok", "redis": "ok" } }` when both dependencies respond. It returns HTTP 503 and marks the failed dependency as `error` otherwise. No credentials or secrets are returned.

## Scripts

- `pnpm run dev` — start with Node's file watcher
- `pnpm run build` — emit JavaScript into `dist/`
- `pnpm start` — start the built server
- `pnpm run typecheck` — check JavaScript with TypeScript's strict `checkJs`
- `pnpm test` — run the health endpoint integration test
- `docker compose down` — stop local services (data remains in named volumes)
- `docker compose down -v` — stop services and delete local data volumes

The Prisma schema currently contains only PostgreSQL connection configuration; business models are intentionally deferred to P1.
